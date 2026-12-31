from etl.firm_links import LinkIndex, hub_path, state_name


def _firm(crd, **extra):
    row = {
        "crd": crd,
        "legal_name": f"FIRM {crd}",
        "business_name": f"FIRM {crd}",
        "state": extra.pop("state", "NY"),
        "country": "United States",
        "aum_total": extra.pop("aum_total", 1_000_000_000),
        "aum_mix": extra.pop("aum_mix", [80, 0, 0, 20]),
    }
    row.update(extra)
    return row


def test_state_hub_paths_and_names():
    assert hub_path("ny") == "/advisers/ny"
    assert state_name("PA") == "Pennsylvania"


def test_related_links_stay_inside_the_known_crd_set():
    firms = [_firm(i, aum_total=1e9 + i * 1e7) for i in range(1, 20)]
    firms.append(_firm(50, state="CA", aum_total=5e9, aum_mix=[0, 0, 90, 10]))
    archived = [_firm(2993, state="FL", aum_total=9e9)]
    index = LinkIndex(firms, archived)
    allowed = {f["crd"] for f in firms} | {2993}

    related = index.related(firms[5])
    linked = [item["crd"] for group in ("similar", "similar_aum", "same_location") for item in related[group]]
    assert linked
    assert all(crd in allowed and crd != firms[5]["crd"] for crd in linked)
    assert related["hub"]["path"] == "/advisers/ny"

    archived_related = index.related(archived[0])
    archived_linked = [
        item["crd"]
        for group in ("similar", "similar_aum", "same_location")
        for item in archived_related[group]
    ]
    assert all(crd in {f["crd"] for f in firms} for crd in archived_linked)
    assert 2993 not in archived_linked


def test_hub_pages_list_only_active_firms():
    firms = [_firm(1, state="NY"), _firm(2, state="CA"), _firm(3, state=None, country="Canada")]
    archived = [_firm(2993, state="NY")]
    pages = {page["slug"]: page for page in LinkIndex(firms, archived).hub_pages() if page["page"] == 1}
    assert set(pages) == {"ca", "ny", "other"}
    assert [f["crd"] for f in pages["ny"]["firms"]] == [1]
    assert [f["crd"] for f in pages["other"]["firms"]] == [3]
    paths = LinkIndex(firms, archived).sitemap_paths()
    assert "/advisers" in paths and "/advisers/ny" in paths
    assert any(path.startswith("/advisers/aum/") for path in paths)
