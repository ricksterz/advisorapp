"""Visible firm content and structured data for each pre-rendered firm page.

gen_static_pages used to template only the <head>: a firm URL served the
right title and canonical but an empty body, so everything a reader or a
crawler could learn about the firm arrived only after ~1.5 MB of JavaScript
and data loaded. This renders the facts that identify and summarize a firm
into the HTML itself:

  * a summary block placed beside the React root (#prerender), using the
    site's own classes so it looks like the page it stands in for. The app
    removes it once the full page has rendered (App.jsx), and leaves it in
    place if the data never loads.
  * schema.org JSON-LD (FinancialService) with the CRD as an identifier and
    the SEC's IAPD page as sameAs.
  * a meta description with the firm's actual numbers.

Every figure is computed the way the frontend computes it (business model
from aum_mix, money formatting, non-advisory staff), and the description
mirrors usePageMeta in FirmDetail.jsx, so the served and hydrated pages
agree. Stdlib only: this runs on the Cloudflare build image's stock python3.
"""

from __future__ import annotations

import html
import json
import re
from pathlib import Path

# Order of firms.json's aum_mix, and the labels frontend/src/segments.js shows.
SEGMENTS = [
    ("wealth", "Wealth manager", "wealth managers"),
    ("registered_funds", "Registered fund manager", "registered fund managers"),
    ("private_funds", "Private fund manager", "private fund managers"),
    ("institutional", "Institutional manager", "institutional managers"),
]
MIXED = ("mixed", "Mixed client base", "firms with a mixed client base")

FUND_TYPE_LABELS = {
    "hedge": "Hedge funds",
    "private_equity": "Private equity",
    "venture": "Venture capital",
    "real_estate": "Real estate",
    "securitized": "Securitized credit",
    "liquidity": "Liquidity funds",
    "other": "Other private funds",
    "mixed": "Several fund types",
}

# Mirrors isFamilyOfficeStyle in frontend/src/segments.js and familyOffice.js.
FAMILY_OFFICE_NAME = re.compile(r"\bfamily\s+offices?\b", re.IGNORECASE)
FAMILY_OFFICE_CLIENT_AUM = 25e6

# Short form of the disclaimer page (frontend/src/components/LegalPage.jsx).
DISCLAIMER = (
    "For informational purposes only. Open Disclosure is independent and is not affiliated with "
    "this firm, the SEC or FINRA. This summary is derived from public records published by the "
    "U.S. government and is provided as is, without warranty as to its accuracy, completeness or "
    "timeliness. It does not constitute investment, legal or tax advice or a recommendation, and a "
    "disclosure is not a finding of wrongdoing. Open Disclosure is not a consumer reporting "
    "agency, and the information may not be used for employment, credit, insurance or other "
    "purposes governed by the FCRA. Users are solely responsible for their "
    "interpretation of this information and should verify it against the official record."
)

IAPD_URL = "https://adviserinfo.sec.gov/firm/summary/{crd}"
TOP_HOLDINGS = 5

# Keep in sync with frontend/src/archivedFirms.js. Firms leave the SEC feed
# for several reasons, so the copy does not say the firm closed.
ARCHIVE_BANNER_TITLE = "No longer SEC-registered"
ARCHIVE_BANNER_BODY = (
    "This firm is not in the current SEC registered-adviser snapshot. "
    "It may have closed, merged, or transitioned to state registration."
)


def esc(text) -> str:
    return html.escape(str(text), quote=True)


def fmt_usd(v) -> str:
    """Mirror of fmtCompactUsd in frontend/src/pulse.js."""
    if v is None:
        return "—"
    if v >= 1e12:
        return f"${v / 1e12:.1f}T"
    if v >= 1e9:
        return f"${v / 1e9:.0f}B" if v >= 1e10 else f"${v / 1e9:.1f}B"
    if v >= 1e6:
        return f"${v / 1e6:.0f}M" if v >= 1e7 else f"${v / 1e6:.1f}M"
    return f"${round(v):,}"


def fmt_count(v) -> str:
    return "—" if v is None else f"{round(v):,}"


def fmt_multiple(m: float) -> str:
    """Mirror of fmtMultiple in frontend/src/trajectory.js."""
    if m >= 2:
        return f"{round(m)}×" if m >= 10 else f"{m:.1f}×"
    pct = round((m - 1) * 100)
    if pct == 0:
        return "unchanged"
    return f"+{pct}%" if pct > 0 else f"−{abs(pct)}%"


def segment(firm: dict) -> tuple[str, str, str] | None:
    """Mirror of firmSegment in frontend/src/segments.js."""
    mix = firm.get("aum_mix")
    if not mix:
        return None
    best = max(range(len(SEGMENTS)), key=lambda i: mix[i])
    return SEGMENTS[best] if mix[best] > 50 else MIXED


def non_advisory(firm: dict) -> int | None:
    total, advisory = firm.get("employees_total"), firm.get("employees_advisory")
    if total is None or advisory is None or advisory > total:
        return None
    return round(total - advisory)


def name_of(firm: dict) -> str:
    return firm.get("business_name") or firm.get("legal_name") or f"CRD {firm['crd']}"


def load_extras(directory: Path) -> dict:
    """The committed per-firm files the summary draws on; any may be absent
    (the dev fixture build has none of them)."""

    def read(name: str):
        path = directory / name
        return json.loads(path.read_text()) if path.exists() else None

    return {
        "growth": read("firm_growth.json"),
        "holdings": read("form_13f.json"),
        "fund_types": read("firm_fund_types.json"),
        "private_funds": read("firm_private_funds.json"),
    }


def _aum_change_clause(multiple: float) -> str:
    """Match GrowthCard.jsx: fell / was unchanged / grew."""
    formatted = fmt_multiple(multiple)
    if formatted == "unchanged":
        return "was unchanged"
    if formatted.startswith("−"):
        return f"fell {formatted[1:]}"
    return f"grew {formatted}"


def _growth_sentence(firm: dict, extras: dict) -> str | None:
    growth = extras.get("growth") or {}
    entry = (growth.get("firms") or {}).get(str(firm["crd"]))
    seg = segment(firm)
    if not entry:
        return None
    for period in (10, 5, 3):
        multiple = entry.get(f"a{period}")
        if multiple is None:
            continue
        text = f"Over the last {period} years, regulatory AUM {_aum_change_clause(multiple)}"
        rank = entry.get(f"r{period}")
        # Rank is present only for firms whose starting AUM cleared the floor.
        # A decline is not a growth rank, so the comparison stays off then too.
        if multiple > 1 and rank is not None and seg:
            capped = max(1, min(99, int(rank)))
            if capped >= 50:
                text += f", faster than {capped}% of peers"
            else:
                text += f", slower than {100 - capped}% of peers"
        return text + "."
    return None


def _holdings(firm: dict, extras: dict) -> tuple[str, list[str]] | None:
    data = extras.get("holdings") or {}
    entry = (data.get("firms") or {}).get(str(firm["crd"]))
    filer = entry and (data.get("filers") or {}).get(entry["cik"])
    if not filer:
        return None
    if not entry.get("own"):
        return (f"Reported within {filer['name']}’s combined 13F filing.", [])
    value = fmt_usd(filer["value"]) if filer.get("values_reliable") else None
    lead = f"{filer['positions']:,} positions" + (f" worth {value}" if value else "")
    return (lead, [h["issuer"] for h in filer.get("top", [])[:TOP_HOLDINGS]])


def location_phrase(firm: dict) -> str | None:
    city = (firm.get("city") or "").strip() or None
    state = firm.get("state")
    country = firm.get("country")
    if city and state:
        return f"{city}, {state}"
    if city:
        return city
    return state or country


def title(firm: dict, archived: bool = False) -> str:
    """Unique document title. Mirrors firmTitle in frontend/src/firmSeo.js."""
    name = name_of(firm)
    loc = location_phrase(firm)
    ident = f"CRD {firm['crd']}, {loc}" if loc else f"CRD {firm['crd']}"
    if archived:
        return f"{name} ({ident}): archival AUM & disclosures | Open Disclosure"
    return f"{name} ({ident}): AUM, Fees & Disclosures | Open Disclosure"


def _clip(text: str, limit: int = 155) -> str:
    if len(text) <= limit:
        return text
    cut = text[: limit - 1].rsplit(" ", 1)[0].rstrip(".,;:")
    return (cut or text[: limit - 1]) + "…"


def description(firm: dict, archived: bool = False) -> str:
    """Meta description with the firm's own numbers, kept near 155 characters.

    Mirrors firmDescription in frontend/src/firmSeo.js.
    """
    name = name_of(firm)
    loc = location_phrase(firm)
    bits = []
    if firm.get("aum_total") is not None:
        bits.append(f"{fmt_usd(firm['aum_total'])} AUM")
    if firm.get("employees_total") is not None:
        bits.append(f"{fmt_count(firm['employees_total'])} employees")
    elif firm.get("employees_advisory") is not None:
        bits.append(f"{fmt_count(firm['employees_advisory'])} advisers")
    disclosures = firm.get("disciplinary_flag_count")
    if disclosures is not None:
        bits.append(f"{int(disclosures)} Item 11 yes")
    fees = _fee_labels(firm)
    if fees and not archived:
        bits.append(fees[0] if len(fees) == 1 else "multiple fee types")
    fact = ", ".join(bits) if bits else "Form ADV profile"
    where = f" {loc}." if loc else ""
    if archived:
        seen = f" Last listed {firm['last_seen']}." if firm.get("last_seen") else ""
        text = f"Archival: {name} (CRD {firm['crd']}): {fact}.{where}{seen}"
    else:
        text = f"{name} (CRD {firm['crd']}): {fact}.{where} Fees and disclosures from Form ADV."
    return _clip(text)


def _fee_labels(firm: dict) -> list[str]:
    return [
        label
        for key, label in (
            ("fee_pct_of_aum", "% of AUM fees"),
            ("fee_performance_based", "performance fees"),
            ("fee_commissions", "commissions"),
        )
        if firm.get(key)
    ]


def _private_funds(firm: dict, extras: dict) -> list[dict]:
    data = extras.get("private_funds") or {}
    funds = (data.get("firms") or {}).get(str(firm["crd"]))
    return funds if isinstance(funds, list) else []


def _custodians(funds: list[dict]) -> list[str]:
    names = []
    seen = set()
    for fund in funds:
        for provider in fund.get("providers") or []:
            if (provider.get("role") or "").lower() != "custodian":
                continue
            name = (provider.get("name") or "").strip()
            if name and name not in seen:
                seen.add(name)
                names.append(name)
    return names


def _client_clause(firm: dict) -> str | None:
    parts = []
    mapping = (
        ("pct_clients_hnw_individuals", "high-net-worth individuals"),
        ("pct_clients_individuals", "individuals"),
        ("pct_clients_pooled_vehicles", "pooled vehicles"),
        ("pct_clients_pension_plans", "pension plans"),
        ("pct_clients_corporations", "corporations"),
        ("pct_clients_other", "other clients"),
    )
    reported = [(firm.get(key), label) for key, label in mapping if firm.get(key)]
    reported.sort(key=lambda item: item[0], reverse=True)
    for share, label in reported[:2]:
        parts.append(f"{round(share)}% {label}")
    if not parts:
        return None
    if len(parts) == 1:
        return f"Reported clients are mainly {parts[0]}."
    return f"Reported clients include {parts[0]} and {parts[1]}."


def summary(firm: dict, extras: dict | None = None, archived: bool = False) -> str:
    """A short factual paragraph unique to this firm's filing.

    Only states fields that are present. Mirrors firmSummary in
    frontend/src/firmSeo.js.
    """
    extras = extras or {}
    name = name_of(firm)
    crd = firm["crd"]
    loc = location_phrase(firm)
    seg = segment(firm)
    sentences = []

    if archived:
        lead = f"{name} (CRD {crd}) is not in the current SEC registered-adviser snapshot"
        if loc:
            lead += f". The last-known filing placed the firm in {loc}"
        sentences.append(lead + ".")
        if firm.get("last_seen"):
            sentences.append(f"This page uses the last-known snapshot from {firm['last_seen']}.")
    else:
        kind = f"a {seg[1].lower()}" if seg else "an SEC-registered investment adviser"
        lead = f"{name} (CRD {crd}) is {kind}"
        if loc:
            lead += f" based in {loc}"
        sentences.append(lead + ".")

    aum = firm.get("aum_total")
    if aum is not None:
        disc = firm.get("aum_discretionary")
        aum_text = f"{'Last-known r' if archived else 'R'}egulatory AUM is {fmt_usd(aum)}"
        if aum and disc is not None:
            share = round(disc / aum * 100)
            if share == 100:
                aum_text += ", all of it discretionary"
            elif share == 0:
                aum_text += ", none of it discretionary"
            else:
                aum_text += f", {share}% discretionary"
        sentences.append(aum_text + ".")

    growth = _growth_sentence(firm, extras)
    if growth:
        sentences.append(growth)

    staff_bits = []
    if firm.get("employees_total") is not None:
        staff_bits.append(f"{fmt_count(firm['employees_total'])} employees")
    if firm.get("employees_advisory") is not None:
        staff_bits.append(f"{fmt_count(firm['employees_advisory'])} advisory professionals")
    if firm.get("accounts_total") is not None:
        staff_bits.append(f"{fmt_count(firm['accounts_total'])} accounts")
    if staff_bits:
        if len(staff_bits) == 1:
            sentences.append(f"The filing reports {staff_bits[0]}.")
        else:
            sentences.append(f"The filing reports {', '.join(staff_bits[:-1])} and {staff_bits[-1]}.")

    client = _client_clause(firm)
    if client:
        sentences.append(client)

    fees = _fee_labels(firm)
    if fees:
        if len(fees) == 1:
            sentences.append(f"Compensation is reported as {fees[0]}.")
        else:
            sentences.append(f"Compensation is reported as {', '.join(fees[:-1])} and {fees[-1]}.")
    elif any(firm.get(k) is False for k in ("fee_pct_of_aum", "fee_performance_based", "fee_commissions")):
        sentences.append("The filing does not report percentage-of-AUM, performance-based or commission compensation.")

    funds = _private_funds(firm, extras)
    if funds:
        n = len(funds)
        fund_text = f"Schedule D lists {n} private fund{'s' if n != 1 else ''}"
        custodians = _custodians(funds)
        if custodians:
            shown = custodians[:2]
            fund_text += f", with {shown[0]}" + (f" and {shown[1]}" if len(shown) > 1 else "") + " named as custodian"
            if len(custodians) > 2:
                fund_text += f" among {len(custodians)} custodians"
        sentences.append(fund_text + ".")
    elif seg and seg[0] == "private_funds":
        fund_type = ((extras.get("fund_types") or {}).get("firms") or {}).get(str(crd))
        if fund_type in FUND_TYPE_LABELS:
            sentences.append(f"The firm's private-fund book is classified as {FUND_TYPE_LABELS[fund_type].lower()}.")

    disclosures = firm.get("disciplinary_flag_count")
    if disclosures is not None:
        n = int(disclosures)
        if n == 0:
            sentences.append("Form ADV Item 11 reports 0 yes answers.")
        else:
            sentences.append(
                f"Form ADV Item 11 reports {n} yes answer{'s' if n != 1 else ''}, which "
                f"{'count' if n != 1 else 'counts'} affirmative answers rather than events."
            )

    return " ".join(sentences)


def archive_banner(crd: int) -> str:
    return (
        '<div class="archive-banner" role="status">'
        f"<strong>{esc(ARCHIVE_BANNER_TITLE)}.</strong> {esc(ARCHIVE_BANNER_BODY)} "
        f'<a href="{esc(IAPD_URL.format(crd=crd))}">Check the official record on SEC IAPD</a>.'
        "</div>"
    )


def _jsonld_script(data: dict) -> str:
    # Filers choose their own names, so nothing they write may be read as
    # markup inside the <script> block. Escaping "</" alone isn't enough: a
    # name containing "<!--<script" makes the HTML parser swallow the rest of
    # the page. JSON's \uXXXX escapes decode to the same characters, so the
    # structured data is unchanged.
    body = (
        json.dumps(data, ensure_ascii=False)
        .replace("&", "\\u0026")
        .replace("<", "\\u003c")
        .replace(">", "\\u003e")
    )
    return f'<script type="application/ld+json">{body}</script>'


def jsonld(firm: dict, site: str, related: dict | None = None) -> str:
    service = {
        "@type": "FinancialService",
        "name": name_of(firm),
        "legalName": firm.get("legal_name"),
        "url": f"{site}/firm/{firm['crd']}",
        "identifier": {"@type": "PropertyValue", "propertyID": "CRD", "value": str(firm["crd"])},
        "sameAs": [IAPD_URL.format(crd=firm["crd"])],
    }
    if firm.get("state") or firm.get("country"):
        address = {"@type": "PostalAddress"}
        if firm.get("state"):
            address["addressRegion"] = firm["state"]
        if firm.get("country"):
            address["addressCountry"] = firm["country"]
        service["address"] = address
    if firm.get("employees_total") is not None:
        service["numberOfEmployees"] = {"@type": "QuantitativeValue", "value": firm["employees_total"]}

    crumbs = [
        {"@type": "ListItem", "position": 1, "name": "Open Disclosure", "item": f"{site}/"},
    ]
    hub = (related or {}).get("hub")
    if hub:
        crumbs.append(
            {
                "@type": "ListItem",
                "position": 2,
                "name": hub["label"],
                "item": f"{site}{hub['path']}",
            }
        )
        crumbs.append(
            {"@type": "ListItem", "position": 3, "name": name_of(firm), "item": f"{site}/firm/{firm['crd']}"}
        )
    else:
        crumbs.append(
            {"@type": "ListItem", "position": 2, "name": name_of(firm), "item": f"{site}/firm/{firm['crd']}"}
        )
    data = {
        "@context": "https://schema.org",
        "@graph": [
            service,
            {"@type": "BreadcrumbList", "itemListElement": crumbs},
        ],
    }
    return _jsonld_script(data)


def _tile(label: str, value: str, sub: str | None = None) -> str:
    sub_html = f'<div class="sub">{esc(sub)}</div>' if sub else ""
    return f'<div class="tile"><div class="label">{esc(label)}</div><div class="value">{esc(value)}</div>{sub_html}</div>'


# Links to the firm's tools, in the served HTML so crawlers can follow them
# before any JavaScript runs. The report and questionnaire are ?view= of this
# same URL, so they share its canonical rather than competing with it.
TOOL_LINKS = (
    ("/firm/{crd}?view=report", "Advisor Intelligence Report"),
    ("/firm/{crd}?view=diligence", "Due-diligence questionnaire"),
    ("/benchmark?firm={crd}", "Benchmark against peers"),
    ("/compare?firms={crd}", "Compare with other firms"),
    ("/fees?firm={crd}", "Fee calculator"),
)


def _tools(crd: int) -> str:
    links = "".join(f'<li><a href="{esc(href.format(crd=crd))}">{esc(label)}</a></li>' for href, label in TOOL_LINKS)
    return f'<nav class="detail-card" aria-label="Tools for this firm"><h2>Tools</h2><ul class="prerender-facts">{links}</ul></nav>'


def _related_list(heading: str, items: list[dict], extra_href: str | None = None, extra_label: str | None = None) -> str:
    if not items and not extra_href:
        return ""
    links = "".join(
        f'<li><a href="/firm/{int(item["crd"])}">{esc(item["name"])}</a>'
        f' <span class="detail-note">CRD {int(item["crd"])}'
        f'{(" · " + fmt_usd(item["aum_total"])) if item.get("aum_total") is not None else ""}</span></li>'
        for item in items
    )
    more = f'<p class="detail-note"><a href="{esc(extra_href)}">{esc(extra_label)}</a></p>' if extra_href and extra_label else ""
    return (
        f'<nav class="detail-card" aria-label="{esc(heading)}"><h2>{esc(heading)}</h2>'
        f'<ul class="prerender-facts">{links}</ul>{more}</nav>'
    )


def related_html(firm: dict, related: dict | None) -> str:
    if not related:
        return ""
    loc = location_phrase(firm)
    hub = related.get("hub") or {}
    city_hub = related.get("city_hub") or {}
    blocks = [
        _related_list("Similar firms", related.get("similar") or []),
        _related_list("Firms with similar AUM", related.get("similar_aum") or []),
        _related_list(
            f"Other advisers in {firm['city']}" if firm.get("city") else "Nearby advisers",
            related.get("same_city") or [],
            city_hub.get("path"),
            city_hub.get("label"),
        ),
        _related_list(
            f"Other advisers in {firm.get('state') or loc}" if (firm.get("state") or loc) else "Other advisers",
            related.get("same_location") or [],
            hub.get("path"),
            hub.get("label"),
        ),
    ]
    aum_hub = related.get("aum_hub") or {}
    if aum_hub.get("path"):
        blocks.append(
            f'<p class="detail-note"><a href="{esc(aum_hub["path"])}">{esc(aum_hub["label"])}</a></p>'
        )
    return "".join(blocks)


def breadcrumbs_html(firm: dict, related: dict | None) -> str:
    hub = (related or {}).get("hub")
    parts = ['<a href="/">Open Disclosure</a>']
    if hub:
        parts.append(f'<a href="{esc(hub["path"])}">{esc(hub["label"])}</a>')
    parts.append(f'<span>{esc(name_of(firm))}</span>')
    return f'<nav class="prerender-crumbs" aria-label="Breadcrumb">{" · ".join(parts)}</nav>'


def body(firm: dict, extras: dict, archived: bool = False, related: dict | None = None) -> str:
    """The summary block shown until the app renders the full page."""
    crd = firm["crd"]
    name = name_of(firm)
    sub = []
    if firm.get("business_name") and firm.get("legal_name") and firm["business_name"] != firm["legal_name"]:
        sub.append(firm["legal_name"])
    sub.append(f"CRD {crd}")
    loc = location_phrase(firm)
    if loc:
        sub.append(loc)

    seg = segment(firm)
    tags = []
    fund_type = ((extras.get("fund_types") or {}).get("firms") or {}).get(str(crd))
    if seg and seg[0] == "private_funds" and fund_type in FUND_TYPE_LABELS:
        tags.append(FUND_TYPE_LABELS[fund_type])
    named = any(FAMILY_OFFICE_NAME.search(firm.get(k) or "") for k in ("legal_name", "business_name"))
    big_clients = seg and seg[0] == "wealth" and (firm.get("aum_per_hnw_client") or 0) >= FAMILY_OFFICE_CLIENT_AUM
    if named or big_clients:
        tags.append("Family-office style")
    if firm.get("broker_dealer"):
        tags.append("Broker-dealer ties")
    chips = ""
    if seg:
        chips = '<div class="segment-row">' + f'<span class="segment-chip">{esc(seg[1])}</span>'
        chips += "".join(f'<span class="segment-tag">{esc(t)}</span>' for t in tags) + "</div>"

    aum = firm.get("aum_total")
    disc = firm.get("aum_discretionary")
    disc_share = f"{round(disc / aum * 100)}% discretionary" if aum and disc is not None else None
    support = non_advisory(firm)
    fees = [
        label
        for key, label in (
            ("fee_pct_of_aum", "% of AUM"),
            ("fee_performance_based", "performance-based"),
            ("fee_commissions", "commissions"),
        )
        if firm.get(key)
    ]
    tiles = "".join(
        [
            _tile("Regulatory AUM", fmt_usd(aum), disc_share),
            _tile(
                "Employees",
                fmt_count(firm.get("employees_total")),
                f"{fmt_count(firm.get('employees_advisory'))} advisory · {fmt_count(support)} non-advisory"
                if support is not None
                else None,
            ),
            _tile("Accounts", fmt_count(firm.get("accounts_total"))),
            _tile(
                "Item 11 yes answers",
                fmt_count(firm.get("disciplinary_flag_count") or 0),
                "Affirmative answers on Form ADV — not a count of events",
            ),
        ]
    )

    facts = []
    if fees:
        facts.append(f"<li>Compensation: {esc(', '.join(fees))}.</li>")
    affils = firm.get("affil_count") or 0
    facts.append(f"<li>{affils} financial-industry affiliation{'' if affils == 1 else 's'} reported.</li>")
    growth = _growth_sentence(firm, extras)
    if growth:
        facts.append(f"<li>{esc(growth)}</li>")
    holdings = _holdings(firm, extras)
    if holdings:
        lead, top = holdings
        line = f"Form 13F: {lead}"
        if top:
            line += f". Largest: {', '.join(top)}"
        facts.append(f"<li>{esc(line.rstrip('.'))}.</li>")

    banner = archive_banner(crd) if archived else ""
    source_note = (
        "Last-known figures from the firm’s Form ADV filing while it was SEC-registered. "
        if archived
        else "From the firm’s Form ADV filing. "
    )
    paragraph = summary(firm, extras, archived=archived)
    return (
        '<div id="prerender"><main class="shell"><section class="firm-detail">'
        f"{breadcrumbs_html(firm, related)}"
        f"{banner}"
        f'<div class="detail-head"><h1>{esc(name)}</h1>'
        f'<p class="detail-sub">{esc(" · ".join(sub))}</p>{chips}</div>'
        f'<p class="firm-summary">{esc(paragraph)}</p>'
        f'<div class="tiles">{tiles}</div>'
        f'<div class="detail-card"><h2>At a glance</h2><ul class="prerender-facts">{"".join(facts)}</ul>'
        f'<p class="detail-note">{source_note}'
        f'<a href="{esc(IAPD_URL.format(crd=crd))}">Official record on adviserinfo.sec.gov</a>.</p></div>'
        f"{related_html(firm, related)}"
        f'{_tools(crd)}'
        f'<p class="pulse-disclaimer">{esc(DISCLAIMER)} <a href="/legal">Full disclaimer</a>.</p>'
        "</section></main></div>"
    )
