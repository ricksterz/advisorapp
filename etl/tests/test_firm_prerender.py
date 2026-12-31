import json

from etl import firm_prerender as fp
from etl.firm_links import LinkIndex
from etl.gen_static_pages import ROOT_DIV, render_firm

PATHSTONE = {
    "crd": 151736,
    "business_name": "PATHSTONE",
    "legal_name": "PATHSTONE FAMILY OFFICE, LLC",
    "state": "NJ",
    "country": "United States",
    "aum_mix": [83, 0, 10, 7],
    "aum_total": 110_000_000_000,
    "aum_discretionary": 65_000_000_000,
    "employees_total": 704,
    "employees_advisory": 365,
    "accounts_total": 27165,
    "fee_pct_of_aum": True,
    "fee_performance_based": True,
    "affil_count": 4,
    "disciplinary_flag_count": 1,
    "pct_clients_hnw_individuals": 70,
    "pct_clients_individuals": 20,
}

EXTRAS = {
    "growth": {
        "rank_floor": 1e8,
        "firms": {"151736": {"a10": 55.2, "r10": 100, "a5": 9.8, "r5": 99}},
    },
    "holdings": {
        "filers": {"0001": {"name": "PATHSTONE", "positions": 1200, "value": 9.5e9, "values_reliable": True,
                            "top": [{"issuer": "APPLE INC"}, {"issuer": "MICROSOFT CORP"}]}},
        "firms": {"151736": {"cik": "0001", "own": True}},
    },
    "fund_types": {"firms": {}},
    "private_funds": {
        "firms": {
            "151736": [
                {
                    "name": "PATHSTONE FUND",
                    "providers": [{"role": "custodian", "name": "STATE STREET BANK & TRUST COMPANY"}],
                }
            ]
        }
    },
}


def test_title_and_description_match_the_frontend():
    # Same text as frontend/src/firmSeo.test.js.
    assert fp.title(PATHSTONE) == "PATHSTONE (CRD 151736, NJ): AUM, Fees & Disclosures | Open Disclosure"
    desc = fp.description(PATHSTONE)
    assert desc.startswith("PATHSTONE (CRD 151736): $110B AUM, 704 employees, 1 Item 11 yes")
    assert len(desc) <= 155
    assert "NJ" in desc


def test_archived_title_description_and_banner():
    firm = {
        "crd": 2993,
        "business_name": "H.M. PAYSON",
        "legal_name": "H. M. PAYSON & CO.",
        "state": "FL",
        "aum_total": 9_089_039_931,
        "employees_advisory": 29,
        "disciplinary_flag_count": 0,
        "last_seen": "2026-09-10",
    }
    assert fp.title(firm, archived=True) == (
        "H.M. PAYSON (CRD 2993, FL): archival AUM & disclosures | Open Disclosure"
    )
    desc = fp.description(firm, archived=True)
    assert desc.startswith("Archival: H.M. PAYSON (CRD 2993):")
    assert "$9.1B AUM" in desc
    assert "Last listed 2026-09-10" in desc
    assert len(desc) <= 155
    out = fp.body(firm, {}, archived=True)
    assert "No longer SEC-registered" in out
    assert "closed, merged, or transitioned to state registration" in out
    assert "adviserinfo.sec.gov/firm/summary/2993" in out
    assert "defunct" not in out.lower() and "terminated" not in out.lower()
    assert "No longer SEC-registered" not in fp.body(PATHSTONE, EXTRAS)
    summary = fp.summary(firm, {}, archived=True)
    assert "not in the current SEC registered-adviser snapshot" in summary
    assert "Last-known regulatory AUM is $9.1B" in summary
    assert "2026-09-10" in summary


def test_summary_uses_only_reported_fields_and_varies_with_the_data():
    text = fp.summary(PATHSTONE, EXTRAS)
    assert "PATHSTONE (CRD 151736) is a wealth manager based in NJ." in text
    assert "Regulatory AUM is $110B, 59% discretionary." in text
    assert "Over the last 10 years, regulatory AUM grew 55×" in text
    assert "704 employees" in text and "365 advisory professionals" in text
    assert "high-net-worth individuals" in text
    assert "% of AUM fees and performance fees" in text
    assert "Schedule D lists 1 private fund" in text
    assert "STATE STREET BANK & TRUST COMPANY named as custodian" in text
    assert "1 yes answer" in text
    sparse = fp.summary({"crd": 1, "legal_name": "SPARSE LLC"}, {})
    assert "SPARSE LLC (CRD 1) is an SEC-registered investment adviser." in sparse
    assert "Regulatory AUM" not in sparse
    assert "custodian" not in sparse
    assert "closed" not in sparse.lower()


def _growth_extras(crd, entry, rank_floor=1e8):
    return {"growth": {"rank_floor": rank_floor, "firms": {str(crd): entry}}}


def test_growth_sentence_negative_flat_positive_and_cohort():
    wealth = {**PATHSTONE, "crd": 7071, "aum_total": 98_000_000}
    # Negative: fell, and no peer comparison even when a rank is present.
    fell = fp._growth_sentence(wealth, _growth_extras(7071, {"a10": 0.895, "r10": 7}))
    assert fell == "Over the last 10 years, regulatory AUM fell 10%."
    assert "faster than" not in fell and "started above" not in fell

    flat = fp._growth_sentence(wealth, _growth_extras(7071, {"a10": 1.0, "r10": 40}))
    assert flat == "Over the last 10 years, regulatory AUM was unchanged."

    grew = fp._growth_sentence(PATHSTONE, _growth_extras(151736, {"a10": 3.4, "r10": 81}))
    assert grew == "Over the last 10 years, regulatory AUM grew 3.4×, faster than 81% of peers."

    slow = fp._growth_sentence(PATHSTONE, _growth_extras(151736, {"a10": 1.12, "r10": 7}))
    assert slow == "Over the last 10 years, regulatory AUM grew +12%, slower than 93% of peers."

    # Out of cohort: growth is stated, rank comparison is omitted.
    unranked = fp._growth_sentence(PATHSTONE, _growth_extras(151736, {"a10": 1.5}))
    assert unranked == "Over the last 10 years, regulatory AUM grew +50%."
    assert "peers" not in unranked

    archived = fp.summary(
        {"crd": 7071, "legal_name": "GARRETT NAGLE", "aum_total": 98_000_000, "state": "MA", "last_seen": "2026-09-10"},
        _growth_extras(7071, {"a10": 0.895, "r10": 7}),
        archived=True,
    )
    assert "regulatory AUM fell 10%." in archived
    assert "faster than" not in archived


def test_money_and_multiples_match_the_frontend_formatters():
    assert [fp.fmt_usd(v) for v in (2.4e12, 1.5e10, 5.78e8, 4.2e9, 3.1e6, 950)] == [
        "$2.4T", "$15B", "$578M", "$4.2B", "$3.1M", "$950",
    ]
    assert [fp.fmt_multiple(m) for m in (55.2, 2.4, 1.23, 1.0, 0.8)] == ["55×", "2.4×", "+23%", "unchanged", "−20%"]


def test_segment_needs_a_majority():
    assert fp.segment(PATHSTONE)[0] == "wealth"
    assert fp.segment({"aum_mix": [40, 30, 20, 10]})[0] == "mixed"
    assert fp.segment({}) is None


def test_body_summarizes_the_filing():
    related = {
        "similar": [{"crd": 2, "name": "PEER LLC", "aum_total": 1e11}],
        "similar_aum": [{"crd": 3, "name": "SIZE LLC", "aum_total": 1.1e11}],
        "same_location": [{"crd": 4, "name": "JERSEY LLC", "aum_total": 5e8}],
        "hub": {"slug": "nj", "path": "/advisers/nj", "label": "Advisers in New Jersey"},
    }
    out = fp.body(PATHSTONE, EXTRAS, related=related)
    assert out.startswith('<div id="prerender">') and out.endswith("</div>")
    assert "<h1>PATHSTONE</h1>" in out
    assert "PATHSTONE FAMILY OFFICE, LLC · CRD 151736 · NJ" in out
    assert "Wealth manager" in out and "$110B" in out and "59% discretionary" in out
    assert "Family-office style" in out  # "family office" in the legal name
    assert "365 advisory · 339 non-advisory" in out
    assert "Item 11 yes answers" in out
    assert "not a count of events" in out
    assert "Disciplinary disclosures" not in out
    assert "faster than 99% of peers" in out  # capped at 99
    assert "1,200 positions worth $9.5B. Largest: APPLE INC, MICROSOFT CORP." in out
    assert "adviserinfo.sec.gov/firm/summary/151736" in out
    assert "not a finding of wrongdoing" in out and 'href="/legal"' in out
    assert 'class="firm-summary"' in out
    assert 'href="/firm/2"' in out and 'href="/advisers/nj"' in out
    # crawlable links to the firm's tools
    assert 'href="/firm/151736?view=report"' in out
    assert 'href="/benchmark?firm=151736"' in out and 'href="/compare?firms=151736"' in out


def test_body_escapes_firm_names_and_works_without_extras():
    firm = {"crd": 1, "legal_name": 'A&B <script>"x"</script>', "aum_total": 5e8}
    out = fp.body(firm, {})
    assert "<script>" not in out and "A&amp;B &lt;script&gt;" in out


def test_jsonld_is_valid_and_cannot_close_its_script_tag():
    tag = fp.jsonld({**PATHSTONE, "legal_name": "X </script> Y"}, "https://open-disclosure.com")
    inner = tag.removeprefix('<script type="application/ld+json">').removesuffix("</script>")
    assert "</script>" not in inner
    data = json.loads(inner)
    service = data["@graph"][0]
    crumbs = data["@graph"][1]
    assert service["identifier"]["value"] == "151736"
    assert service["sameAs"] == ["https://adviserinfo.sec.gov/firm/summary/151736"]
    assert service["address"] == {"@type": "PostalAddress", "addressRegion": "NJ", "addressCountry": "United States"}
    assert crumbs["@type"] == "BreadcrumbList"


def test_jsonld_cannot_open_a_comment_that_swallows_the_page():
    # "<!--<script" would put the HTML parser in a state where the closing
    # </script> no longer ends the block, blanking the rest of the page.
    name = "Evil <!--<script> & Co"
    tag = fp.jsonld({**PATHSTONE, "legal_name": name, "state": "<!--"}, "https://open-disclosure.com")
    inner = tag.removeprefix('<script type="application/ld+json">').removesuffix("</script>")
    assert not any(ch in inner for ch in "<>&")
    data = json.loads(inner)
    assert data["@graph"][0]["legalName"] == name
    assert data["@graph"][0]["address"]["addressRegion"] == "<!--"


def test_render_firm_places_summary_after_the_root_and_jsonld_in_the_head():
    template = f"<html><head><title>T</title></head><body>{ROOT_DIV}</body></html>"
    # render() needs the real head tags; exercise only the two insertions here.
    page = template.replace("</head>", "x</head>")
    from etl import gen_static_pages

    original = gen_static_pages.render
    gen_static_pages.render = lambda t, **_: t
    try:
        out = render_firm(page, PATHSTONE, "https://open-disclosure.com", EXTRAS)
    finally:
        gen_static_pages.render = original
    head, body = out.split("</head>")
    assert 'application/ld+json' in head
    assert body.index(ROOT_DIV) < body.index('id="prerender"')


def test_related_links_only_target_known_crds():
    firms = [
        PATHSTONE,
        {**PATHSTONE, "crd": 2, "business_name": "PEER A", "aum_total": 90_000_000_000},
        {**PATHSTONE, "crd": 3, "business_name": "PEER B", "aum_total": 80_000_000_000, "state": "NY"},
        {**PATHSTONE, "crd": 4, "business_name": "PEER C", "aum_total": 70_000_000_000},
    ]
    archived = [{"crd": 2993, "business_name": "H.M. PAYSON", "state": "FL", "aum_total": 9e9}]
    index = LinkIndex(firms, archived)
    related = index.related(PATHSTONE)
    allowed = {151736, 2, 3, 4, 2993}
    for group in ("similar", "similar_aum", "same_location"):
        for item in related[group]:
            assert item["crd"] in allowed
            assert item["crd"] != 151736
    html = fp.related_html(PATHSTONE, related)
    assert 'href="/firm/999999"' not in html
    archived_related = index.related(archived[0])
    for group in ("similar", "similar_aum", "same_location"):
        for item in archived_related[group]:
            assert item["crd"] in {151736, 2, 3, 4}
