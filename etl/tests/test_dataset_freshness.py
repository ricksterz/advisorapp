"""Side-dataset staleness allowances. No network: the firm-list date is passed in."""

import json
from datetime import UTC, date, datetime
from pathlib import Path

from etl.dataset_freshness import (
    DATASETS,
    assess,
    expected_13f_period,
    expected_form_d,
    expected_january_year,
    main,
    parse_generated_at,
)

ROOT = Path(__file__).resolve().parents[2]
FIRMS_AT = datetime(2026, 12, 16, 5, 9, 30, tzinfo=UTC)


def _write(root: Path, spec, payload: dict) -> None:
    path = root / spec.path
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload))


def _fresh_payload(kind: str) -> dict:
    if kind == "form_13f":
        return {"generated_at": "2026-12-01T00:00:00+00:00", "period": "2026-09-30"}
    if kind == "form_d":
        return {"generated_at": "2026-12-01T00:00:00+00:00", "as_of": "2026Q2"}
    if kind == "january":
        return {"generated_at": "2026-12-01T00:00:00+00:00", "end_year": 2026, "years": [2025, 2026]}
    return {"generated_at": "2026-12-01T00:00:00+00:00"}


def test_catalog_files_are_in_the_repo():
    for spec in DATASETS:
        assert (ROOT / spec.path).is_file(), spec.path


def test_allowances_for_quarterly_and_january_sources():
    # 13F Q3 2026 is due 14 Nov; plus 21 days the data set counts from 5 Dec.
    assert expected_13f_period(date(2026, 12, 16)) == date(2026, 9, 30)
    assert expected_13f_period(date(2026, 12, 4)) == date(2026, 6, 30)
    # Form D Q3 (ended 30 Sep) is not expected until 120 days later, 28 Jan.
    assert expected_form_d(date(2026, 12, 16)) == (2026, 2)
    assert expected_form_d(date(2027, 2, 1)) == (2026, 3)
    # The January report for a year counts from 15 February.
    assert expected_january_year(date(2026, 12, 16)) == 2026
    assert expected_january_year(date(2027, 2, 14)) == 2026
    assert expected_january_year(date(2027, 2, 15)) == 2027


def test_current_files_pass_and_an_old_workstation_file_does_not(tmp_path):
    for spec in DATASETS:
        _write(tmp_path, spec, _fresh_payload(spec.kind))
    assert not any(item.stale for item in assess(tmp_path, FIRMS_AT))

    deal = next(spec for spec in DATASETS if spec.name == "deal_flags")
    _write(tmp_path, deal, {"generated_at": "2026-09-10T05:35:03+00:00"})
    stale = [item.name for item in assess(tmp_path, FIRMS_AT) if item.stale]
    assert stale == ["deal_flags"]


def test_generated_at_at_the_end_of_a_long_line_still_counts(tmp_path):
    spec = next(item for item in DATASETS if item.name == "firm_history")
    path = tmp_path / spec.path
    path.parent.mkdir(parents=True)
    # Longer than the head window, with the timestamp only after the blob,
    # which is how firm_history.json is written.
    path.write_text(
        '{"quarters":["2026-06-30"],"firms":{"1":'
        + ("1" * 20000)
        + '},"generated_at":"2026-09-10T05:19:23+00:00"}'
    )
    for other in DATASETS:
        if other.name != "firm_history":
            _write(tmp_path, other, _fresh_payload(other.kind))
    history = next(item for item in assess(tmp_path, FIRMS_AT) if item.name == "firm_history")
    assert history.observed == "2026-09-10"
    assert history.stale


def test_january_dataset_can_be_dated_by_its_years_array(tmp_path):
    for spec in DATASETS:
        payload = _fresh_payload(spec.kind)
        if spec.name == "firm_trajectory":
            payload = {"generated_at": "2026-10-18T00:00:00+00:00", "years": [2013, 2026]}
        _write(tmp_path, spec, payload)
    trajectory = next(item for item in assess(tmp_path, FIRMS_AT) if item.name == "firm_trajectory")
    assert trajectory.observed == "2026"
    assert not trajectory.stale


def test_form_13f_from_the_previous_quarter_is_behind_once_the_next_is_due(tmp_path):
    for spec in DATASETS:
        payload = _fresh_payload(spec.kind)
        if spec.kind == "form_13f":
            payload["period"] = "2026-06-30"
        _write(tmp_path, spec, payload)
    form = next(item for item in assess(tmp_path, FIRMS_AT) if item.name == "form_13f")
    assert form.stale
    assert form.observed == "2026-06-30"


def test_cli_writes_a_report_and_exits_nonzero_when_behind(tmp_path, capsys):
    for spec in DATASETS:
        _write(tmp_path, spec, _fresh_payload(spec.kind))
    report = tmp_path / "report.md"
    code = main(["--root", str(tmp_path), "--firms-at", "2026-12-16T05:09:30+00:00", "--markdown", str(report)])
    assert code == 0
    assert "0 of" in report.read_text()
    capsys.readouterr()

    deal = next(spec for spec in DATASETS if spec.name == "deal_flags")
    _write(tmp_path, deal, {"generated_at": "2026-09-10T00:00:00+00:00"})
    code = main(["--root", str(tmp_path), "--firms-at", "2026-12-16T05:09:30+00:00", "--markdown", str(report)])
    assert code == 1
    text = report.read_text()
    assert "deal_flags" in text
    assert "| behind |" in text


def test_parse_generated_at_accepts_a_prefix_or_a_timestamp():
    assert parse_generated_at('{"generated_at":"2026-12-16T05:09:30+00:00","count":1}') == FIRMS_AT
    assert parse_generated_at("2026-12-16T05:09:30Z") == FIRMS_AT
