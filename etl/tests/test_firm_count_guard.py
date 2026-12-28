"""Firm-count deploy guard: floor, regression vs production, safe baseline."""

import json
from pathlib import Path

import pytest

from etl.firm_count_guard import (
    MIN_FIRM_COUNT,
    SAFE_BASELINE,
    check_firm_count,
    count_from_firms_json,
    main,
    minimum_allowed,
    parse_count_prefix,
    published_baseline,
)

ROOT = Path(__file__).resolve().parents[2]
PAGES_WORKFLOW = ROOT / ".github" / "workflows" / "pages.yml"


def _write_firms(path: Path, n: int, declared: int | None = None) -> Path:
    firms = [{"crd": i, "legal_name": f"FIRM {i}"} for i in range(n)]
    payload = {"generated_at": "2026-12-19T21:36:09+00:00", "firms": firms}
    if declared is None:
        payload["count"] = n
    else:
        payload["count"] = declared
    path.write_text(json.dumps(payload))
    return path


def test_parse_count_prefix_reads_the_published_header():
    prefix = '{"generated_at":"2026-12-19T21:36:09+00:00","count":17292,"firms":['
    assert parse_count_prefix(prefix) == 17292
    assert parse_count_prefix('{"generated_at":"x"}') is None


def test_minimum_allowed_keeps_the_floor_and_the_decline_cap():
    assert minimum_allowed(500) == MIN_FIRM_COUNT
    assert minimum_allowed(17292) == 16427  # floor(17292 * 0.95)
    assert minimum_allowed(SAFE_BASELINE) == 16150


def test_published_baseline_uses_the_highest_live_count():
    counts = {
        "https://pages.example/firms.json": 17292,
        "https://prod.example/firms.json": 17200,
    }
    baseline, source = published_baseline(
        tuple(counts), fetch=lambda url: counts[url]
    )
    assert baseline == 17292
    assert source == "https://pages.example/firms.json"


def test_published_baseline_falls_back_without_weakening_the_guard():
    baseline, source = published_baseline(
        ("https://pages.example/firms.json",), fetch=lambda url: None
    )
    assert baseline == SAFE_BASELINE
    assert source == "safe baseline"

    # A previous bad deploy of the 3-firm fixture is not a usable baseline.
    baseline, source = published_baseline(
        ("https://pages.example/firms.json",), fetch=lambda url: 3
    )
    assert baseline == SAFE_BASELINE
    assert "safe baseline" in source


def test_count_from_firms_json_rejects_a_count_mismatch(tmp_path):
    path = _write_firms(tmp_path / "firms.json", 3, declared=99)
    with pytest.raises(SystemExit, match="does not match"):
        count_from_firms_json(path)


def test_check_firm_count_blocks_the_sample_fixture_and_a_collapse():
    check_firm_count(17292, 17292, "live")
    check_firm_count(17000, 17292, "live")  # within 5%

    with pytest.raises(SystemExit, match="only 3 firms"):
        check_firm_count(3, 17292, "live")
    with pytest.raises(SystemExit, match="collapsed"):
        check_firm_count(8000, 17292, "live")
    with pytest.raises(SystemExit, match="collapsed"):
        check_firm_count(15000, SAFE_BASELINE, "safe baseline")


def test_cli_accepts_a_stable_list_and_rejects_a_collapse(tmp_path):
    ok = _write_firms(tmp_path / "ok.json", 17200)
    assert main(["--firms-json", str(ok), "--published-count", "17292"]) == 0

    collapsed = _write_firms(tmp_path / "collapsed.json", 8000)
    with pytest.raises(SystemExit, match="collapsed"):
        main(["--firms-json", str(collapsed), "--published-count", "17292"])

    sample = _write_firms(tmp_path / "sample.json", 3)
    with pytest.raises(SystemExit, match="only 3 firms"):
        main(["--firms-json", str(sample), "--published-count", "17292"])


def test_cli_published_count_below_the_safe_baseline_does_not_weaken_the_guard(tmp_path):
    path = _write_firms(tmp_path / "firms.json", 15000)
    with pytest.raises(SystemExit, match="collapsed"):
        main(["--firms-json", str(path), "--published-count", "3"])


def test_pages_workflow_never_publishes_the_sample_fixture():
    text = PAGES_WORKFLOW.read_text()
    assert "sample_adv_base.csv" not in text
    assert "building from sample fixture" not in text
    assert "python -m etl.fetch_latest" in text
    assert "python -m etl.firm_count_guard --firms-json frontend/public/firms.json" in text
    # fetch_latest is no longer wrapped in `elif ...; then` with a fixture else.
    assert "elif python -m etl.fetch_latest" not in text
