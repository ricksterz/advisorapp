"""Archive merge, re-registration, and backfill helpers."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from etl.archive_firms import (
    backfill_records,
    history_snapshot,
    merge_archive,
    parse_iapd,
    sitemap_dropoffs,
    snapshot_record,
    update_from_snapshots,
    write_archive,
)

ROOT = Path(__file__).resolve().parents[2]
PAGES_WORKFLOW = ROOT / ".github" / "workflows" / "pages.yml"


def _firm(crd, name, **extra):
    row = {"crd": crd, "legal_name": name, "aum_total": extra.pop("aum_total", 1_000_000), "state": "NY"}
    row.update(extra)
    return row


def test_snapshot_keeps_last_known_profile_fields():
    record = snapshot_record(
        _firm(2993, "H. M. PAYSON & CO.", business_name="H.M. PAYSON", disciplinary_flag_count=0),
        "2026-09-10",
    )
    assert record["crd"] == 2993
    assert record["legal_name"] == "H. M. PAYSON & CO."
    assert record["last_seen"] == "2026-09-10"
    assert record["aum_total"] == 1_000_000


def test_dropoffs_join_the_archive_and_keep_earlier_records():
    previous = [_firm(1, "STAYS"), _firm(2, "LEAVES")]
    current = [_firm(1, "STAYS")]
    archive = merge_archive(current, previous, [_firm(9, "OLDER", last_seen="2026-08-14")], last_seen="2026-12-28")
    by_crd = {row["crd"]: row for row in archive}
    assert set(by_crd) == {2, 9}
    assert by_crd[2]["legal_name"] == "LEAVES"
    assert by_crd[2]["last_seen"] == "2026-12-28"
    assert by_crd[9]["last_seen"] == "2026-08-14"


def test_reregistered_firm_leaves_the_archive():
    current = [_firm(1, "STAYS"), _firm(2, "BACK")]
    previous_archive = [_firm(2, "LEAVES", last_seen="2026-09-10"), _firm(9, "OLDER", last_seen="2026-08-14")]
    archive = merge_archive(current, [_firm(1, "STAYS"), _firm(2, "LEAVES")], previous_archive, last_seen="2026-12-28")
    assert [row["crd"] for row in archive] == [9]


def test_missing_previous_snapshot_does_not_wipe_the_archive():
    current = [_firm(1, "STAYS")]
    previous_archive = [_firm(2, "LEAVES", last_seen="2026-09-10")]
    archive = merge_archive(current, None, previous_archive, last_seen=None)
    assert [row["crd"] for row in archive] == [2]


def test_update_refuses_the_sample_fixture(tmp_path):
    current = tmp_path / "firms.json"
    current.write_text(json.dumps({"generated_at": "2026-07-10T00:00:00+00:00", "firms": [_firm(1, "A")]}))
    with pytest.raises(SystemExit, match="refusing to refresh the archive"):
        update_from_snapshots(json.loads(current.read_text()), tmp_path / "archived_firms.json")


def test_update_writes_cumulative_archive(tmp_path):
    current = {
        "generated_at": "2026-12-28T00:00:00+00:00",
        "firms": [_firm(i, f"F{i}") for i in range(1000)],
    }
    previous = {
        "generated_at": "2026-11-05T00:00:00+00:00",
        "firms": [_firm(i, f"F{i}") for i in range(1000)] + [_firm(5000, "GONE LLC")],
    }
    archive_path = tmp_path / "archived_firms.json"
    write_archive(archive_path, [_firm(5001, "OLDER", last_seen="2026-08-14")])
    merged = update_from_snapshots(
        current,
        archive_path,
        previous_payload=previous,
        previous_archive_payload=json.loads(archive_path.read_text()),
    )
    by_crd = {row["crd"]: row for row in merged}
    assert set(by_crd) == {5000, 5001}
    assert by_crd[5000]["legal_name"] == "GONE LLC"
    assert by_crd[5000]["last_seen"] == "2026-11-05"
    payload = json.loads(archive_path.read_text())
    assert payload["count"] == 2


def test_history_snapshot_uses_the_last_reported_quarter():
    history = {
        "quarters": ["2025-06-30", "2025-09-30", "2026-06-30"],
        "firms": {
            "2993": {
                "aum_total": [1.0, 2.0, None],
                "aum_discretionary": [1.0, 2.0, None],
                "employees_advisory": [3, 4, None],
                "disciplinary_flag_count": [0, 1, None],
            }
        },
    }
    snap = history_snapshot(2993, history)
    assert snap["aum_total"] == 2.0
    assert snap["disciplinary_flag_count"] == 1
    assert snap["last_seen"] == "2025-09-30"


def test_parse_iapd_reads_name_and_location():
    payload = {
        "hits": {
            "hits": [
                {
                    "_source": {
                        "iacontent": json.dumps(
                            {
                                "basicInformation": {
                                    "firmName": "H. M. PAYSON & CO.",
                                    "iaFirmName": "H.M. PAYSON",
                                },
                                "iaFirmAddressDetails": {
                                    "officeAddress": {"state": "FL", "country": "United States"}
                                },
                            }
                        )
                    }
                }
            ]
        }
    }
    assert parse_iapd(payload) == {
        "legal_name": "H. M. PAYSON & CO.",
        "business_name": "H.M. PAYSON",
        "state": "FL",
        "country": "United States",
    }


def test_backfill_fills_name_from_lookup_and_skips_active_crds():
    dropoffs = {2993: "2026-09-10", 105958: "2026-09-10"}
    filled = backfill_records(
        {105958},
        dropoffs,
        None,
        [],
        lookup=lambda crd: {"legal_name": "H. M. PAYSON & CO.", "state": "FL"} if crd == 2993 else {},
        pause=0,
    )
    assert [row["crd"] for row in filled] == [2993]
    assert filled[0]["legal_name"] == "H. M. PAYSON & CO."
    assert filled[0]["last_seen"] == "2026-09-10"


def test_sitemap_dropoffs_reads_committed_history():
    # The committed sitemap is a real historical firm list; CRD 105958 is
    # Vanguard and must not be treated as a drop-off when it is still active.
    found = sitemap_dropoffs(ROOT, {105958})
    assert 105958 not in found
    assert found, "expected historical sitemap CRDs that are not in the tiny active set"


def test_pages_workflow_refreshes_the_archive_after_export():
    text = PAGES_WORKFLOW.read_text()
    assert "python -m etl.archive_firms" in text
    assert "--fetch-published" in text
    assert "frontend/public/archived_firms.json" in text
    # Archive after the firm-count guard, before the frontend build copies public/.
    assert text.index("firm_count_guard") < text.index("etl.archive_firms")
    assert text.index("etl.archive_firms") < text.index("Build frontend")
