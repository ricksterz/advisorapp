"""Tests for the per-route <head> pre-render.

The failure this guards against is silent: a template whose tags no longer
match the substitution patterns would emit thousands of pages that still
carry the homepage canonical, which looks like a successful deploy while
Search Console keeps dropping every firm page.
"""

from __future__ import annotations

import json
import re

import pytest

from etl.gen_static_pages import generate, render, verify_template

# Mirrors the real built index.html, including Vite's multi-line meta tags.
TEMPLATE = """<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta
      name="description"
      content="Open Disclosure benchmarks every SEC-registered investment adviser."
    />
    <title>Open Disclosure — SEC Form ADV adviser benchmarking</title>

    <link rel="canonical" href="https://open-disclosure.com/" />

    <meta property="og:title" content="Open Disclosure — SEC Form ADV adviser benchmarking" />
    <meta
      property="og:description"
      content="Benchmark every SEC-registered investment adviser."
    />
    <meta property="og:url" content="https://open-disclosure.com/" />
    <meta name="twitter:title" content="Open Disclosure — SEC Form ADV adviser benchmarking" />
    <meta
      name="twitter:description"
      content="Benchmark every SEC-registered investment adviser."
    />
  </head>
  <body><div id="root"></div></body>
</html>
"""


def write_site(tmp_path, firms):
    dist = tmp_path / "dist"
    dist.mkdir()
    (dist / "index.html").write_text(TEMPLATE)
    data = tmp_path / "firms.json"
    data.write_text(json.dumps({"generated_at": "2026-08-09T00:00:00+00:00", "firms": firms}))
    return data, dist


def test_render_replaces_every_head_tag():
    out = render(
        TEMPLATE,
        title="ACME ADVISORS — Form ADV profile · Open Disclosure",
        description="ACME ADVISORS (CRD 1, NY): regulatory AUM.",
        canonical="https://open-disclosure.com/firm/1",
    )
    assert '<link rel="canonical" href="https://open-disclosure.com/firm/1" />' in out
    assert "<title>ACME ADVISORS — Form ADV profile · Open Disclosure</title>" in out
    assert '<meta property="og:url" content="https://open-disclosure.com/firm/1" />' in out
    # the homepage canonical must be gone, not merely supplemented
    assert 'href="https://open-disclosure.com/"' not in out
    assert "Open Disclosure — SEC Form ADV adviser benchmarking" not in out


def test_firm_names_with_html_metacharacters_are_escaped():
    out = render(
        TEMPLATE,
        title='SMITH & JONES "CAPITAL" <LLC>',
        description="A & B",
        canonical="https://open-disclosure.com/firm/2",
    )
    assert "&amp;" in out and "&quot;" in out and "&lt;LLC&gt;" in out
    # a raw quote would terminate the content attribute early
    assert '<meta property="og:title" content="SMITH &amp; JONES' in out


def test_backslash_in_name_does_not_corrupt_output():
    # re.sub treats \g and \1 in the replacement as group references, so an
    # unescaped backslash would either raise or silently splice in match text.
    out = render(
        TEMPLATE,
        title=r"A\1 \g<0> BACKSLASH LLC",
        description="d",
        canonical="https://open-disclosure.com/firm/3",
    )
    # Backslashes survive verbatim; the angle brackets are HTML-escaped, which
    # is what keeps them from closing the content attribute.
    assert r"A\1 \g&lt;0&gt; BACKSLASH LLC" in out


def test_generate_writes_one_page_per_firm(tmp_path):
    firms = [
        {"crd": 101, "legal_name": "ALPHA LLC", "business_name": "ALPHA", "state": "NY"},
        {"crd": 202, "legal_name": "BETA LLC", "business_name": None, "state": None},
    ]
    data, dist = write_site(tmp_path, firms)
    generate(data, "https://open-disclosure.com", dist, max_files=1000)

    alpha = (dist / "firm" / "101.html").read_text()
    assert '<link rel="canonical" href="https://open-disclosure.com/firm/101" />' in alpha
    assert "ALPHA (CRD 101)" in alpha
    assert "<title>ALPHA (CRD 101, NY): AUM, Fees &amp; Disclosures | Open Disclosure</title>" in alpha
    assert "BreadcrumbList" in alpha
    assert 'href="/advisers/ny"' in alpha

    # falls back to legal_name, and omits the state clause when absent
    beta = (dist / "firm" / "202.html").read_text()
    assert "BETA LLC (CRD 202)" in beta
    assert "<title>BETA LLC (CRD 202): AUM, Fees &amp; Disclosures | Open Disclosure</title>" in beta


def test_generate_writes_pulse_sections(tmp_path):
    data, dist = write_site(tmp_path, [])
    generate(data, "https://open-disclosure.com", dist, max_files=1000)

    assert (dist / "pulse.html").exists()
    capital = (dist / "pulse" / "capital-formation.html").read_text()
    assert (
        '<link rel="canonical" href="https://open-disclosure.com/pulse/capital-formation" />'
        in capital
    )
    assert "Capital formation — Industry Pulse · Open Disclosure" in capital


def test_prerendered_home_and_pulse_pages_link_to_firms_and_hubs(tmp_path):
    data, dist = write_site(
        tmp_path,
        [{"crd": 105958, "legal_name": "LISTED FIRM LLC", "business_name": None, "state": "NY", "aum_total": 2e9}],
    )
    generate(data, "https://open-disclosure.com", dist, max_files=1000)
    home = (dist / "index.html").read_text()
    assert 'href="/advisers"' in home
    assert 'href="/firm/105958"' in home
    assert 'href="/advisers/ny"' in home
    for name in ("pulse.html", "pulse/growth.html", "pulse/private-funds.html"):
        page = (dist / name).read_text()
        assert 'href="/firm/105958"' in page
        assert 'href="/advisers"' in page


def test_generate_writes_the_tool_pages(tmp_path):
    data, dist = write_site(tmp_path, [])
    generate(data, "https://open-disclosure.com", dist, max_files=1000)
    for path in ("compare", "fees", "benchmark", "watchlist"):
        page = (dist / f"{path}.html").read_text()
        assert f'<link rel="canonical" href="https://open-disclosure.com/{path}" />' in page
    fees = (dist / "fees.html").read_text()
    assert "<title>Wealth management fee calculator · Open Disclosure</title>" in fees
    assert "no firm&#x27;s fees or industry averages are assumed" in fees


def test_generate_writes_archived_firm_pages_and_skips_unknown_crds(tmp_path):
    firms = [{"crd": 101, "legal_name": "ALPHA LLC", "business_name": "ALPHA", "state": "NY"}]
    data, dist = write_site(tmp_path, firms)
    archived = tmp_path / "archived_firms.json"
    archived.write_text(
        json.dumps(
            {
                "firms": [
                    {
                        "crd": 2993,
                        "legal_name": "H. M. PAYSON & CO.",
                        "business_name": "H.M. PAYSON",
                        "state": "FL",
                        "aum_total": 9089039931,
                        "last_seen": "2026-09-10",
                    }
                ]
            }
        )
    )
    generate(data, "https://open-disclosure.com", dist, max_files=1000, archived_path=archived)

    page = (dist / "firm" / "2993.html").read_text()
    assert '<link rel="canonical" href="https://open-disclosure.com/firm/2993" />' in page
    assert "<title>H.M. PAYSON (CRD 2993, FL): archival AUM &amp; disclosures | Open Disclosure</title>" in page
    assert "No longer SEC-registered" in page
    assert "closed, merged, or transitioned to state registration" in page
    assert 'name="robots" content="noindex"' not in page
    assert "Last-known regulatory AUM" in page
    assert not (dist / "firm" / "1.html").exists()
    # related links on the archival page point at the active firm, never a 404 CRD
    assert 'href="/firm/101"' in page
    assert 'href="/firm/1"' not in page


def test_generate_writes_a_not_found_page_without_the_homepage_canonical(tmp_path):
    data, dist = write_site(tmp_path, [])
    generate(data, "https://open-disclosure.com", dist, max_files=1000)
    page = (dist / "404.html").read_text()
    assert "<title>Page not found · Open Disclosure</title>" in page
    assert '<meta name="robots" content="noindex" />' in page
    assert 'rel="canonical"' not in page
    assert 'property="og:url"' not in page
    assert "https://open-disclosure.com/" not in page
    # The app still boots, so a visitor can leave the 404 without a reload.
    assert '<div id="root"></div>' in page


def test_generate_writes_state_hub_pages(tmp_path):
    firms = [
        {"crd": 101, "legal_name": "ALPHA LLC", "business_name": "ALPHA", "state": "NY", "aum_total": 2e9},
        {"crd": 202, "legal_name": "BETA LLC", "business_name": None, "state": "CA", "aum_total": 1e9},
    ]
    data, dist = write_site(tmp_path, firms)
    generate(data, "https://open-disclosure.com", dist, max_files=1000)
    index = (dist / "advisers.html").read_text()
    assert '<link rel="canonical" href="https://open-disclosure.com/advisers" />' in index
    assert 'href="/advisers/ny"' in index and 'href="/advisers/ca"' in index
    ny = (dist / "advisers" / "ny.html").read_text()
    assert '<link rel="canonical" href="https://open-disclosure.com/advisers/ny" />' in ny
    assert 'href="/firm/101"' in ny
    assert 'href="/firm/202"' not in ny
    assert 'href="/firm/1"' not in ny


def test_generate_writes_the_disclaimer_page(tmp_path):
    data, dist = write_site(tmp_path, [])
    generate(data, "https://open-disclosure.com", dist, max_files=1000)
    legal = (dist / "legal.html").read_text()
    assert '<link rel="canonical" href="https://open-disclosure.com/legal" />' in legal
    assert "<title>Disclaimer and terms of use · Open Disclosure</title>" in legal


def test_file_count_guard_fails_before_the_workers_limit(tmp_path):
    firms = [{"crd": i, "legal_name": f"F{i}", "state": "NY"} for i in range(30)]
    data, dist = write_site(tmp_path, firms)
    with pytest.raises(SystemExit, match="exceeds the 10 guard"):
        generate(data, "https://open-disclosure.com", dist, max_files=10)


def test_template_that_lost_a_tag_is_rejected(tmp_path):
    # The silent-failure case: canonical tag renamed/removed by a future edit.
    broken = TEMPLATE.replace('<link rel="canonical" href="https://open-disclosure.com/" />', "")
    with pytest.raises(SystemExit, match="expected exactly 1 'canonical' tag"):
        verify_template(broken)


def test_generate_requires_a_built_template(tmp_path):
    data = tmp_path / "firms.json"
    data.write_text(json.dumps({"firms": []}))
    empty = tmp_path / "dist"
    empty.mkdir()
    with pytest.raises(SystemExit, match="run the frontend build"):
        generate(data, "https://open-disclosure.com", empty, max_files=1000)


def test_inline_script_hashes_skip_external_and_data_scripts():
    from etl.gen_static_pages import inline_script_hashes

    page = (
        '<script type="application/ld+json">{"a":1}</script>'
        '<script src="/x.js"></script>'
        "<script>alert(1)</script>"
    )
    # sha256 of "alert(1)"
    assert inline_script_hashes(page) == ["'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='"]


def test_build_fails_when_an_inline_script_is_missing_from_the_csp(tmp_path):
    import pytest

    from etl.gen_static_pages import inline_script_hashes, verify_csp

    page = "<html><head><script>alert(1)</script></head></html>"
    headers = tmp_path / "_headers"
    headers.write_text("/*\n  Content-Security-Policy: script-src 'self'\n")
    with pytest.raises(SystemExit):
        verify_csp(page, headers)
    headers.write_text(f"/*\n  Content-Security-Policy: script-src 'self' {inline_script_hashes(page)[0]}\n")
    verify_csp(page, headers)  # no error
    verify_csp(page, tmp_path / "missing")  # no _headers: nothing to check


def test_the_real_index_html_matches_the_real_csp():
    from pathlib import Path

    from etl.gen_static_pages import inline_script_hashes

    root = Path(__file__).resolve().parents[2] / "frontend"
    headers = (root / "public" / "_headers").read_text()
    # Vite bundles inline type="module" scripts into the app's JS file, so
    # only the classic inline scripts survive into the served HTML.
    source = re.sub(r'<script type="module">.*?</script>', "", (root / "index.html").read_text(), flags=re.DOTALL)
    hashes = inline_script_hashes(source)
    assert len(hashes) == 2  # canonical-domain redirect, theme
    for h in hashes:
        assert h in headers, f"{h} missing from frontend/public/_headers script-src"


def test_inline_script_hashes_match_any_case_and_spaced_end_tags():
    from etl.gen_static_pages import inline_script_hashes

    page = (
        '<SCRIPT>alert(1)</SCRIPT\t\n bar><Script Type="Application/LD+JSON">{}</script>'
        "<script>alert(1)</script >"
    )
    assert inline_script_hashes(page) == ["'sha256-bhHHL3z2vDgxUt0W3dWQOrprscmda2Y5pLsLg4GF+pI='"] * 2
