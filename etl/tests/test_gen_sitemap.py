"""Sitemap lists active firms only."""

import json

from etl.gen_sitemap import generate


def test_sitemap_excludes_archived_firms(tmp_path):
    data = tmp_path / "firms.json"
    data.write_text(
        json.dumps(
            {
                "generated_at": "2026-12-28T00:00:00+00:00",
                "firms": [{"crd": 105958, "legal_name": "VANGUARD", "state": "PA", "aum_total": 1e12}],
            }
        )
    )
    (tmp_path / "archived_firms.json").write_text(
        json.dumps({"firms": [{"crd": 2993, "legal_name": "H. M. PAYSON & CO."}]})
    )
    out = tmp_path / "dist"
    generate(data, "https://open-disclosure.com", out)
    sitemap = (out / "sitemap.xml").read_text()
    assert "https://open-disclosure.com/firm/105958" in sitemap
    assert "/firm/2993" not in sitemap
    assert "https://open-disclosure.com/advisers" in sitemap
    assert "https://open-disclosure.com/advisers/pa" in sitemap
    assert "https://open-disclosure.com/advisers/aum/" in sitemap
