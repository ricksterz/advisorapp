"""Pre-render per-route <head> metadata for the SPA's real URLs.

The app is a single-page app: every route is served the same index.html, whose
canonical URL is the homepage. FirmDetail.jsx patches the canonical, title and
description after React mounts, on the assumption that crawlers render JS.
Google does render JS, but it evaluated the canonical it was *served* and took
it at face value -- so all ~17K firm URLs reported as "Alternate page with
proper canonical tag" in Search Console, meaning every one of them was
consolidated into the homepage and dropped from the index.

This writes a real HTML file per route with the correct <head> already in it:
dist/firm/{crd}.html, dist/pulse.html, dist/pulse/{section}.html. Cloudflare's
static-asset host serves /firm/105958 from firm/105958.html automatically, and
an unknown path is dist/404.html, which Cloudflare serves with status 404
(not_found_handling "404-page"). That file is the app shell with a not-found
title, noindex, and no homepage canonical — not a copy of the homepage.

Firm pages also carry visible content and structured data (etl/firm_prerender.py):
a summary of the firm's filing beside the React root, which the app replaces
once it renders, and schema.org JSON-LD. Pulse pages get only the <head>.

The metadata strings here intentionally mirror the ones FirmDetail.jsx and
App.jsx set at runtime, so the pre-rendered and hydrated states agree.

Usage:
    python -m etl.gen_static_pages --data frontend/public/firms.json \
        --site https://open-disclosure.com --out frontend/dist
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import html
import json
import re
from html.parser import HTMLParser
from pathlib import Path

from etl import firm_prerender
from etl.firm_links import LinkIndex, hub_path

# Workers Static Assets caps a version at 20,000 files on the Free plan
# (100,000 on Paid). One file per firm puts the site within a few thousand of
# that ceiling, so the build fails loudly here rather than at deploy time,
# where the error surfaces as an opaque upload rejection.
DEFAULT_MAX_FILES = 19_000

DEFAULT_TITLE = "Open Disclosure — Investment adviser due diligence from SEC filings"

# Mirrors PULSE_TITLES in App.jsx.
PULSE_TITLES = {
    "": "Industry Pulse",
    "advisers": "Adviser counts & growth — Industry Pulse",
    "assets": "Assets & AUM bands — Industry Pulse",
    "private-funds": "Private funds — Industry Pulse",
    "disclosures": "Disclosures — Industry Pulse",
    "capital-formation": "Capital formation — Industry Pulse",
    "service-providers": "Service providers — Industry Pulse",
    "growth": "Fastest-growing advisers — Industry Pulse",
}

# The site's tools: each its own URL with its own canonical, title and
# description. Mirrors the document.title each page sets at runtime.
TOOL_PAGES = {
    "compare": (
        "Compare advisers · Open Disclosure",
        ("Compare up to four SEC-registered investment advisers side by side: AUM, staffing, "
        "client mix, fees, conflicts of interest, growth and disciplinary history, with peer "
        "percentiles and the differences that matter, from public Form ADV filings."),
    ),
    "fees": (
        "Wealth management fee calculator · Open Disclosure",
        ("Calculate what an advisory fee schedule costs from $1M to $100M+, compare tiered and "
        "breakpoint schedules, and see the long-term effect of advisory fees and fund expenses. "
        "Every input is yours; no firm's fees or industry averages are assumed."),
    ),
    "benchmark": (
        "Benchmark my firm · Open Disclosure",
        ("Benchmark an RIA's growth, staffing, productivity, client composition and business model "
        "against a peer group of SEC-registered advisers you define, from public Form ADV data."),
    ),
    "watchlist": (
        "Watchlist · Open Disclosure",
        ("Follow investment advisers and see material changes in their SEC filings since you started "
        "following, with private notes kept in your browser."),
    ),
}

# Each pattern must match exactly once in the template. A silently-unmatched
# substitution would emit thousands of pages that still carry the homepage
# canonical -- worse than doing nothing, because the deploy would look fixed
# while Search Console kept dropping the pages. Vite preserves the source's
# multi-line meta tags, hence the \s+ between attributes.
_SUBSTITUTIONS = {
    "title": re.compile(r"<title>.*?</title>", re.DOTALL),
    "description": re.compile(r'<meta\s+name="description"\s+content="[^"]*"\s*/>', re.DOTALL),
    "canonical": re.compile(r'<link rel="canonical" href="[^"]*"\s*/>'),
    "og:title": re.compile(r'<meta property="og:title" content="[^"]*"\s*/>'),
    "og:description": re.compile(
        r'<meta\s+property="og:description"\s+content="[^"]*"\s*/>', re.DOTALL
    ),
    "og:url": re.compile(r'<meta property="og:url" content="[^"]*"\s*/>'),
    "twitter:title": re.compile(r'<meta name="twitter:title" content="[^"]*"\s*/>'),
    "twitter:description": re.compile(
        r'<meta\s+name="twitter:description"\s+content="[^"]*"\s*/>', re.DOTALL
    ),
}


# Where firm content goes: right after the React root, so the app can mount
# beside it and remove it once the real page has rendered.
ROOT_DIV = '<div id="root"></div>'


def verify_template(template: str) -> None:
    """Fail before writing anything if the built HTML no longer matches."""
    if template.count(ROOT_DIV) != 1 or template.count("</head>") != 1:
        raise SystemExit(
            f"error: expected exactly one {ROOT_DIV} and one </head> in the template — "
            "frontend/index.html changed shape; update etl/gen_static_pages.py to match."
        )
    for name, pattern in _SUBSTITUTIONS.items():
        found = len(pattern.findall(template))
        if found != 1:
            raise SystemExit(
                f"error: expected exactly 1 '{name}' tag in the template, found {found}. "
                "frontend/index.html changed shape — update _SUBSTITUTIONS in "
                "etl/gen_static_pages.py to match."
            )


# Inline <script> blocks a browser executes: no src, and not a data block
# such as JSON-LD (which a Content Security Policy doesn't govern).
_DATA_TYPES = ("application/ld+json", "application/json")


class _ScriptCollector(HTMLParser):
    """Collects inline <script> bodies the way a browser tokenizes them.

    A real HTML tokenizer rather than a regex: tag names in any case, end tags
    with whitespace or junk attributes ("</SCRIPT foo>"), and script contents
    taken verbatim (convert_charrefs=False), which is what the CSP hash covers.
    """

    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.scripts: list[tuple[dict, str]] = []
        self._attrs: dict | None = None
        self._body: list[str] = []

    def handle_starttag(self, tag, attrs):
        if tag == "script":
            self._attrs = {k.lower(): (v or "") for k, v in attrs}
            self._body = []

    def handle_data(self, data):
        if self._attrs is not None:
            self._body.append(data)

    def handle_endtag(self, tag):
        if tag == "script" and self._attrs is not None:
            self.scripts.append((self._attrs, "".join(self._body)))
            self._attrs = None


def inline_script_hashes(page: str) -> list[str]:
    """CSP source expressions ('sha256-...') for each executable inline script.

    Skips scripts with a src and data blocks such as JSON-LD, which a Content
    Security Policy doesn't govern.
    """
    collector = _ScriptCollector()
    collector.feed(page)
    collector.close()
    out = []
    for attrs, body in collector.scripts:
        if "src" in attrs or attrs.get("type", "").strip().lower() in _DATA_TYPES or not body.strip():
            continue
        digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
        out.append(f"'sha256-{digest}'")
    return out


def verify_csp(template: str, headers_path: Path) -> None:
    """Fail if an inline script in the page isn't allowed by the CSP in _headers.

    A hash-based script-src breaks the moment someone edits one of those
    inline scripts — silently, in production, and only once the policy is
    enforced. Checking at build time turns that into a failed deploy instead.
    """
    if not headers_path.exists():
        return
    headers = headers_path.read_text()
    if "script-src" not in headers:
        return
    missing = [h for h in inline_script_hashes(template) if h not in headers]
    if missing:
        raise SystemExit(
            "error: index.html has inline scripts the Content Security Policy in _headers "
            f"doesn't allow: {', '.join(missing)}. Update script-src in "
            "frontend/public/_headers with these hashes (and drop any stale ones)."
        )


def render(template: str, *, title: str, description: str, canonical: str) -> str:
    t, d, c = (html.escape(x, quote=True) for x in (title, description, canonical))
    replacements = {
        "title": f"<title>{t}</title>",
        "description": f'<meta name="description" content="{d}" />',
        "canonical": f'<link rel="canonical" href="{c}" />',
        "og:title": f'<meta property="og:title" content="{t}" />',
        "og:description": f'<meta property="og:description" content="{d}" />',
        "og:url": f'<meta property="og:url" content="{c}" />',
        "twitter:title": f'<meta name="twitter:title" content="{t}" />',
        "twitter:description": f'<meta name="twitter:description" content="{d}" />',
    }
    out = template
    for name, pattern in _SUBSTITUTIONS.items():
        # count=1 with an already-verified single match; escape the replacement
        # so a firm name containing a backslash or \g can't corrupt the output.
        out = pattern.sub(replacements[name].replace("\\", r"\\"), out, count=1)
    return out


def firm_meta(firm: dict, site: str, archived: bool = False) -> tuple[str, str, str]:
    """Title, description and canonical for one firm — mirrors FirmDetail.jsx."""
    return (
        firm_prerender.title(firm, archived=archived),
        firm_prerender.description(firm, archived=archived),
        f"{site}/firm/{firm['crd']}",
    )


def render_firm(
    template: str,
    firm: dict,
    site: str,
    extras: dict,
    archived: bool = False,
    related: dict | None = None,
) -> str:
    """A firm's page: its <head> tags, JSON-LD, and the visible summary."""
    title, description, canonical = firm_meta(firm, site, archived=archived)
    page = render(template, title=title, description=description, canonical=canonical)
    page = page.replace("</head>", f"    {firm_prerender.jsonld(firm, site, related)}\n  </head>", 1)
    return page.replace(
        ROOT_DIV, ROOT_DIV + firm_prerender.body(firm, extras, archived=archived, related=related), 1
    )


def _hub_firm_items(firms: list[dict]) -> str:
    return "".join(
        "<li>"
        f'<a href="/firm/{int(firm["crd"])}">{firm_prerender.esc(firm_prerender.name_of(firm))}</a>'
        f' <span class="detail-note">CRD {int(firm["crd"])}'
        f'{(" · " + firm_prerender.fmt_usd(firm["aum_total"])) if firm.get("aum_total") is not None else ""}'
        "</span></li>"
        for firm in firms
    )


def render_advisers_index(template: str, site: str, hubs: list[dict], firm_count: int) -> str:
    title = "Investment advisers by state · Open Disclosure"
    description = (
        f"Browse {firm_count:,} SEC-registered investment advisers by principal-office state, "
        "from public Form ADV filings."
    )
    page = render(template, title=title, description=description, canonical=f"{site}/advisers")
    items = "".join(
        f'<li><a href="{firm_prerender.esc(hub_path(hub["slug"]))}">{firm_prerender.esc(hub["title"])}</a>'
        f' <span class="detail-note">{len(hub["firms"]):,} firms</span></li>'
        for hub in hubs
    )
    body = (
        '<div id="prerender"><main class="shell"><section class="firm-detail">'
        '<nav class="prerender-crumbs" aria-label="Breadcrumb"><a href="/">Open Disclosure</a> · '
        "<span>Advisers by state</span></nav>"
        "<h1>Investment advisers by state</h1>"
        f'<p class="firm-summary">{firm_count:,} SEC-registered investment advisers, grouped by the '
        "principal-office state or country on Form ADV. Each state page links to the firm profiles.</p>"
        f'<ul class="prerender-facts">{items}</ul>'
        "</section></main></div>"
    )
    return page.replace(ROOT_DIV, ROOT_DIV + body, 1)


def render_advisers_hub(template: str, site: str, hub: dict) -> str:
    n = len(hub["firms"])
    aum = sum(firm.get("aum_total") or 0 for firm in hub["firms"])
    title = f"{hub['title']} · Open Disclosure"
    description = firm_prerender._clip(
        f"{n:,} SEC-registered advisers in {hub['location']}, with {firm_prerender.fmt_usd(aum)} combined regulatory AUM."
    )
    canonical = f"{site}{hub_path(hub['slug'])}"
    page = render(template, title=title, description=description, canonical=canonical)
    body = (
        '<div id="prerender"><main class="shell"><section class="firm-detail">'
        '<nav class="prerender-crumbs" aria-label="Breadcrumb"><a href="/">Open Disclosure</a> · '
        '<a href="/advisers">Advisers by state</a> · '
        f'<span>{firm_prerender.esc(hub["title"])}</span></nav>'
        f'<h1>{firm_prerender.esc(hub["title"])}</h1>'
        f'<p class="firm-summary">{n:,} SEC-registered investment adviser{"s" if n != 1 else ""} '
        f'list a principal office in {firm_prerender.esc(hub["location"])}. Combined regulatory AUM is '
        f"{firm_prerender.fmt_usd(aum)}. Figures come from public Form ADV filings.</p>"
        f'<ul class="prerender-facts">{_hub_firm_items(hub["firms"])}</ul>'
        "</section></main></div>"
    )
    return page.replace(ROOT_DIV, ROOT_DIV + body, 1)


NOT_FOUND_TITLE = "Page not found · Open Disclosure"
NOT_FOUND_DESCRIPTION = (
    "This page is not on Open Disclosure. The address may be mistyped, or the firm "
    "may no longer be in the SEC’s registered-adviser snapshot. "
    "Archival pages remain available for firms that have left the SEC feed."
)


def render_not_found(template: str) -> str:
    """SPA shell for unknown URLs: not-found title, noindex, no homepage canonical.

    The document still boots the app, so client-side routing keeps working when
    a visitor follows a link off the 404. Crawlers that do not run JS already
    see a not-found page rather than the homepage.
    """
    page = render(
        template,
        title=NOT_FOUND_TITLE,
        description=NOT_FOUND_DESCRIPTION,
        canonical="https://open-disclosure.com/",
    )
    page = _SUBSTITUTIONS["canonical"].sub("", page, count=1)
    page = _SUBSTITUTIONS["og:url"].sub("", page, count=1)
    return page.replace("</head>", '    <meta name="robots" content="noindex" />\n  </head>', 1)


def load_archived_firms(archived_path: Path | None, active_crds: set[int]) -> list[dict]:
    if archived_path is None or not archived_path.is_file():
        return []
    payload = json.loads(archived_path.read_text())
    firms = payload.get("firms") if isinstance(payload, dict) else None
    if not isinstance(firms, list):
        return []
    out = []
    for firm in firms:
        try:
            crd = int(firm["crd"])
        except (KeyError, TypeError, ValueError):
            continue
        if crd in active_crds:
            continue
        out.append(firm)
    return out


def generate(
    data_path: Path,
    site: str,
    out_dir: Path,
    max_files: int,
    extras_dir: Path | None = None,
    archived_path: Path | None = None,
) -> int:
    site = site.rstrip("/")
    template_path = out_dir / "index.html"
    if not template_path.exists():
        raise SystemExit(
            f"error: {template_path} not found — run the frontend build before this step."
        )
    template = template_path.read_text()
    verify_template(template)
    verify_csp(template, out_dir / "_headers")

    payload = json.loads(data_path.read_text())
    firms = payload["firms"]
    extras = firm_prerender.load_extras(extras_dir) if extras_dir else {}
    written = 0

    firm_dir = out_dir / "firm"
    firm_dir.mkdir(parents=True, exist_ok=True)
    active_crds = set()
    if archived_path is None:
        sibling = data_path.parent / "archived_firms.json"
        archived_path = sibling if sibling.is_file() else None
    archived_firms = load_archived_firms(archived_path, {int(f["crd"]) for f in firms if f.get("crd") is not None})
    links = LinkIndex(firms, archived_firms)
    for firm in firms:
        page = render_firm(template, firm, site, extras, related=links.related(firm))
        (firm_dir / f"{firm['crd']}.html").write_text(page)
        written += 1
        try:
            active_crds.add(int(firm["crd"]))
        except (KeyError, TypeError, ValueError):
            pass

    # Archival pages are real files so a direct visit is HTTP 200. They stay
    # out of sitemap.xml, which is generated from firms.json alone.
    for firm in archived_firms:
        page = render_firm(template, firm, site, extras, archived=True, related=links.related(firm))
        (firm_dir / f"{firm['crd']}.html").write_text(page)
        written += 1

    hubs = links.hub_pages()
    (out_dir / "advisers.html").write_text(render_advisers_index(template, site, hubs, len(firms)))
    written += 1
    advisers_dir = out_dir / "advisers"
    advisers_dir.mkdir(parents=True, exist_ok=True)
    for hub in hubs:
        (advisers_dir / f"{hub['slug']}.html").write_text(render_advisers_hub(template, site, hub))
        written += 1

    # The disclaimer page: its own canonical and a description that says what it is.
    legal = render(
        template,
        title="Disclaimer and terms of use · Open Disclosure",
        description=(
            "Disclaimer and terms of use for Open Disclosure: information provided for "
            "informational purposes only, derived from public U.S. government records, without "
            "warranty. Not investment advice or a consumer report; a disclosure is not a finding "
            "of wrongdoing. Privacy: no accounts, notes stay in your browser, aggregate usage "
            "analytics only."
        ),
        canonical=f"{site}/legal",
    )
    (out_dir / "legal.html").write_text(legal)
    written += 1

    for path, (title, description) in TOOL_PAGES.items():
        page = render(template, title=title, description=description, canonical=f"{site}/{path}")
        (out_dir / f"{path}.html").write_text(page)
        written += 1

    # Pulse sections are a handful of URLs but hit the same homepage-canonical
    # problem, and they are in the sitemap too.
    for section, label in PULSE_TITLES.items():
        path = "pulse" if not section else f"pulse/{section}"
        page = render(
            template,
            title=f"{label} · Open Disclosure",
            description=(
                f"{label}: industry-wide statistics for SEC-registered investment "
                "advisers, reconstructed from public Form ADV filings."
            ),
            canonical=f"{site}/{path}",
        )
        dest = out_dir / f"{path}.html"
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_text(page)
        written += 1

    # Unknown URLs, including a CRD that is neither listed nor archived, are
    # this document. Workers serves it with status 404; GitHub Pages does too.
    (out_dir / "404.html").write_text(render_not_found(template))
    written += 1

    total = sum(1 for p in out_dir.rglob("*") if p.is_file())
    if total > max_files:
        raise SystemExit(
            f"error: {total} files in {out_dir} exceeds the {max_files} guard "
            "(Workers Static Assets allows 20,000 per version on the Free plan). "
            "Upgrade the plan or stop pre-rendering the long tail of firms."
        )

    print(f"wrote {written} pre-rendered pages to {out_dir} ({total} files total)")
    return written


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("--data", type=Path, required=True, help="firms.json path")
    parser.add_argument(
        "--archived",
        type=Path,
        default=None,
        help="archived_firms.json path (defaults to archived_firms.json beside --data)",
    )
    parser.add_argument("--site", required=True, help="canonical site origin")
    parser.add_argument("--out", type=Path, required=True, help="the built dist directory")
    parser.add_argument(
        "--max-files",
        type=int,
        default=DEFAULT_MAX_FILES,
        help=f"fail if dist ends up with more files than this (default {DEFAULT_MAX_FILES})",
    )
    parser.add_argument(
        "--extras",
        type=Path,
        default=Path(__file__).resolve().parent.parent / "frontend" / "public",
        help="directory holding firm_growth.json, form_13f.json and firm_fund_types.json",
    )
    args = parser.parse_args()
    generate(args.data, args.site, args.out, args.max_files, args.extras, args.archived)


if __name__ == "__main__":
    main()
