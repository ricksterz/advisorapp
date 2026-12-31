"""Keep last-known snapshots of firms that leave the SEC registered-adviser feed.

The monthly Pages refresh rebuilds ``firms.json`` from the latest SEC file.
Firms that drop off that list used to become HTTP 404s. This module writes
``archived_firms.json``: a cumulative, lightweight snapshot so those CRDs
stay available as archival due-diligence pages. A firm that later reappears
in ``firms.json`` is removed from the archive.

The committed ``firms.json`` is a 3-firm sample, so a Pages run fetches the
currently published list (and the currently published archive) before
comparing. Side datasets and historical ``sitemap.xml`` commits supply CRDs
for a one-time backfill of firms that left before this file existed; IAPD
fills in the name and location those side files do not carry.

Usage:
    python -m etl.archive_firms --current frontend/public/firms.json \\
        --archive frontend/public/archived_firms.json --fetch-published
    python -m etl.archive_firms --backfill --current /tmp/live_firms.json \\
        --archive frontend/public/archived_firms.json
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess  # nosec B404 - git log/show of committed sitemap.xml only
import sys
import time
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from etl.config import REPO_ROOT

DEFAULT_ARCHIVE = REPO_ROOT / "frontend" / "public" / "archived_firms.json"
DEFAULT_HISTORY = REPO_ROOT / "frontend" / "public" / "firm_history.json"
PAGES_FIRMS_URL = "https://ricksterz.github.io/advisorapp/firms.json"
PAGES_ARCHIVE_URL = "https://ricksterz.github.io/advisorapp/archived_firms.json"
PRODUCTION_FIRMS_URL = "https://open-disclosure.com/firms.json"
PRODUCTION_ARCHIVE_URL = "https://open-disclosure.com/archived_firms.json"
IAPD_FIRM_URL = "https://api.adviserinfo.sec.gov/search/firm/{crd}"

# Real bulk data is thousands of firms. A shorter list is the sample fixture
# or a broken export, and must not be treated as the previous snapshot.
MIN_SNAPSHOT_COUNT = 1000

# Fields the firm page and the archival prerender actually read. Extra keys
# on a firms.json record (client mix, fee flags, segment inputs) are copied
# too when the previous snapshot still has them, so a drop-off keeps the
# same last-known profile the live page had.
SNAPSHOT_FIELDS = (
    "crd",
    "legal_name",
    "business_name",
    "city",
    "state",
    "country",
    "website_url",
    "aum_total",
    "aum_discretionary",
    "aum_non_discretionary",
    "employees_total",
    "employees_advisory",
    "accounts_total",
    "disciplinary_flag_count",
    "affil_count",
    "fee_pct_of_aum",
    "fee_performance_based",
    "fee_commissions",
    "pct_clients_individuals",
    "pct_clients_hnw_individuals",
    "pct_clients_pension_plans",
    "pct_clients_pooled_vehicles",
    "pct_clients_corporations",
    "pct_clients_other",
    "aum_mix",
    "aum_per_hnw_client",
    "broker_dealer",
)

_SITEMAP_CRD = re.compile(r"/firm/(\d+)")
_SITEMAP_LASTMOD = re.compile(r"<lastmod>([^<]+)</lastmod>")
_USER_AGENT = "Open Disclosure archive refresh (github.com/ricksterz/advisorapp)"
# api.adviserinfo.sec.gov 403s the research User-Agent the rest of the ETL
# uses; a browser-like string is what the live firm pages already send.
_IAPD_USER_AGENT = "Mozilla/5.0 (compatible; OpenDisclosure/1.0; +https://open-disclosure.com)"


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def load_json(path: Path) -> dict | None:
    if not path.is_file():
        return None
    return json.loads(path.read_text())


def firms_from_payload(payload: dict | None) -> list[dict]:
    if not payload:
        return []
    firms = payload.get("firms")
    return firms if isinstance(firms, list) else []


def snapshot_date(payload: dict | None) -> str | None:
    generated = (payload or {}).get("generated_at")
    if not generated:
        return None
    return str(generated)[:10]


def crd_of(firm: dict) -> int | None:
    try:
        return int(firm["crd"])
    except (KeyError, TypeError, ValueError):
        return None


def snapshot_record(firm: dict, last_seen: str | None) -> dict:
    """Last-known profile for one firm, plus the date it was still listed."""
    record = {}
    for key in SNAPSHOT_FIELDS:
        if key in firm and firm[key] is not None:
            record[key] = firm[key]
    crd = crd_of(firm)
    if crd is None:
        raise ValueError("archive record needs a CRD")
    record["crd"] = crd
    if last_seen:
        record["last_seen"] = last_seen
    elif firm.get("last_seen"):
        record["last_seen"] = firm["last_seen"]
    return record


def merge_archive(
    current_firms: list[dict],
    previous_firms: list[dict] | None,
    previous_archive: list[dict] | None,
    *,
    last_seen: str | None,
) -> list[dict]:
    """Drop-offs join the archive; re-registered CRDs leave it.

    ``previous_firms`` is the snapshot that was live before ``current_firms``.
    When it is missing, the existing archive is kept and only re-registrations
    are applied, so a failed fetch cannot invent or wipe history.
    """
    active = {crd for firm in current_firms if (crd := crd_of(firm)) is not None}
    archived: dict[int, dict] = {}
    for record in previous_archive or []:
        crd = crd_of(record)
        if crd is None or crd in active:
            continue
        archived[crd] = snapshot_record(record, record.get("last_seen"))
    for firm in previous_firms or []:
        crd = crd_of(firm)
        if crd is None or crd in active:
            continue
        archived[crd] = snapshot_record(firm, last_seen)
    return [archived[crd] for crd in sorted(archived)]


def write_archive(path: Path, firms: list[dict], generated_at: str | None = None) -> None:
    payload = {
        "generated_at": generated_at or _now(),
        "count": len(firms),
        "firms": firms,
    }
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, separators=(",", ":")))
    print(f"wrote {len(firms)} archived firms to {path}")


def fetch_json(url: str, timeout: int = 60) -> dict | None:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": _USER_AGENT, "Accept": "application/json"},
    )
    try:
        # URLs are the Pages / production constants, not user input.
        with urllib.request.urlopen(request, timeout=timeout) as resp:  # nosec B310
            if getattr(resp, "status", 200) != 200:
                return None
            return json.loads(resp.read().decode("utf-8"))
    except (OSError, urllib.error.URLError, TimeoutError, ValueError, json.JSONDecodeError):
        return None


def published_payload(urls: tuple[str, ...], fetch=fetch_json) -> dict | None:
    """First reachable firms.json whose list is large enough to be real."""
    for url in urls:
        payload = fetch(url)
        if len(firms_from_payload(payload)) >= MIN_SNAPSHOT_COUNT:
            return payload
    return None


def published_archive(urls: tuple[str, ...], fetch=fetch_json) -> dict | None:
    for url in urls:
        payload = fetch(url)
        if payload and isinstance(payload.get("firms"), list):
            return payload
    return None


def last_history_value(series) -> object:
    if not isinstance(series, list):
        return None
    for value in reversed(series):
        if value is not None:
            return value
    return None


def history_snapshot(crd: int, history: dict | None) -> dict:
    if not history:
        return {}
    entry = (history.get("firms") or {}).get(str(crd))
    if not entry:
        return {}
    out = {}
    mapping = {
        "aum_total": "aum_total",
        "aum_discretionary": "aum_discretionary",
        "employees_advisory": "employees_advisory",
        "disciplinary_flag_count": "disciplinary_flag_count",
    }
    for src, dest in mapping.items():
        value = last_history_value(entry.get(src))
        if value is not None:
            out[dest] = value
    quarters = history.get("quarters") or []
    if quarters:
        # Last quarter this CRD still had a figure, else the file's last quarter.
        last_seen = None
        aum = entry.get("aum_total") or []
        for quarter, value in zip(quarters, aum):
            if value is not None:
                last_seen = str(quarter)[:10]
        out["last_seen"] = last_seen or str(quarters[-1])[:10]
    return out


def sitemap_dropoffs(repo: Path, active: set[int]) -> dict[int, str]:
    """CRDs that appeared in a committed sitemap and are not in ``active``.

    Maps each CRD to the lastmod of the newest sitemap that still listed it.
    """
    try:
        log = subprocess.check_output(  # nosec B603 B607
            ["git", "log", "--pretty=%H", "--", "frontend/public/sitemap.xml"],
            cwd=repo,
            text=True,
        )
    except (OSError, subprocess.CalledProcessError):
        return {}
    last_seen: dict[int, str] = {}
    for commit in log.split():
        try:
            text = subprocess.check_output(  # nosec B603 B607
                ["git", "show", f"{commit}:frontend/public/sitemap.xml"],
                cwd=repo,
                text=True,
            )
        except (OSError, subprocess.CalledProcessError):
            continue
        lastmod_match = _SITEMAP_LASTMOD.search(text)
        lastmod = lastmod_match.group(1)[:10] if lastmod_match else None
        for match in _SITEMAP_CRD.finditer(text):
            crd = int(match.group(1))
            if crd in active or crd in last_seen:
                continue
            if lastmod:
                last_seen[crd] = lastmod
            else:
                last_seen[crd] = ""
    return last_seen


def parse_iapd(payload: dict) -> dict:
    hits = ((payload or {}).get("hits") or {}).get("hits") or []
    if not hits:
        return {}
    source = hits[0].get("_source") or {}
    raw = source.get("iacontent")
    if not raw:
        return {}
    try:
        content = json.loads(raw) if isinstance(raw, str) else raw
    except json.JSONDecodeError:
        return {}
    basic = content.get("basicInformation") or {}
    address = ((content.get("iaFirmAddressDetails") or {}).get("officeAddress")) or {}
    out = {}
    legal = basic.get("firmName")
    business = basic.get("iaFirmName")
    if legal:
        out["legal_name"] = legal
    if business:
        out["business_name"] = business
    if address.get("city"):
        out["city"] = address["city"]
    if address.get("state"):
        out["state"] = address["state"]
    if address.get("country"):
        out["country"] = address["country"]
    return out


def fetch_iapd(crd: int, timeout: int = 20) -> dict:
    request = urllib.request.Request(
        IAPD_FIRM_URL.format(crd=crd),
        headers={"User-Agent": _IAPD_USER_AGENT, "Accept": "application/json"},
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout) as resp:  # nosec B310
            return parse_iapd(json.loads(resp.read().decode("utf-8")))
    except (OSError, urllib.error.URLError, TimeoutError, ValueError, json.JSONDecodeError):
        return {}


def backfill_records(
    active: set[int],
    dropoffs: dict[int, str],
    history: dict | None,
    existing: list[dict],
    lookup=fetch_iapd,
    pause: float = 0.05,
) -> list[dict]:
    archived = {crd: record for record in existing if (crd := crd_of(record)) is not None}
    for crd, sitemap_seen in dropoffs.items():
        if crd in active:
            continue
        record = dict(archived.get(crd) or {})
        record["crd"] = crd
        hist = history_snapshot(crd, history)
        for key, value in hist.items():
            record.setdefault(key, value)
        if sitemap_seen:
            record["last_seen"] = sitemap_seen
        elif hist.get("last_seen") and not record.get("last_seen"):
            record["last_seen"] = hist["last_seen"]
        if not record.get("legal_name") and not record.get("business_name"):
            record.update(lookup(crd))
            if pause:
                time.sleep(pause)
        if not record.get("legal_name") and not record.get("business_name"):
            record["legal_name"] = f"CRD {crd}"
        archived[crd] = snapshot_record(record, record.get("last_seen"))
    return [archived[crd] for crd in sorted(archived) if crd not in active]


def update_from_snapshots(
    current_payload: dict,
    archive_path: Path,
    *,
    previous_payload: dict | None = None,
    previous_archive_payload: dict | None = None,
) -> list[dict]:
    current_firms = firms_from_payload(current_payload)
    if len(current_firms) < MIN_SNAPSHOT_COUNT:
        sys.exit(
            f"error: current firms.json has {len(current_firms)} firms; "
            "refusing to refresh the archive from a sample or truncated list"
        )
    previous_firms = firms_from_payload(previous_payload)
    if previous_firms and len(previous_firms) < MIN_SNAPSHOT_COUNT:
        previous_firms = []
        previous_payload = None
    local_archive = firms_from_payload(load_json(archive_path))
    published_archive_firms = firms_from_payload(previous_archive_payload)
    # Prefer the published archive: a monthly Pages run checks out main, whose
    # committed archive can lag the last deploy.
    previous_archive = published_archive_firms or local_archive
    merged = merge_archive(
        current_firms,
        previous_firms or None,
        previous_archive,
        last_seen=snapshot_date(previous_payload),
    )
    write_archive(archive_path, merged)
    return merged


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--current", type=Path, required=True, help="newly exported firms.json")
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE)
    parser.add_argument("--previous", type=Path, help="previous firms.json (tests / local)")
    parser.add_argument("--previous-archive", type=Path, help="previous archived_firms.json")
    parser.add_argument(
        "--fetch-published",
        action="store_true",
        help="download the live firms.json and archived_firms.json before merging",
    )
    parser.add_argument(
        "--backfill",
        action="store_true",
        help="add CRDs from historical sitemap.xml commits that are no longer listed",
    )
    parser.add_argument("--history", type=Path, default=DEFAULT_HISTORY)
    parser.add_argument("--repo", type=Path, default=REPO_ROOT)
    parser.add_argument("--skip-iapd", action="store_true", help="backfill without IAPD lookups")
    args = parser.parse_args(argv)

    current_payload = load_json(args.current)
    if not current_payload:
        sys.exit(f"error: {args.current} not found")

    previous_payload = load_json(args.previous) if args.previous else None
    previous_archive_payload = load_json(args.previous_archive) if args.previous_archive else None
    if args.fetch_published:
        previous_payload = previous_payload or published_payload(
            (PAGES_FIRMS_URL, PRODUCTION_FIRMS_URL)
        )
        previous_archive_payload = previous_archive_payload or published_archive(
            (PAGES_ARCHIVE_URL, PRODUCTION_ARCHIVE_URL)
        )
        if previous_payload is None:
            print(
                "warning: could not fetch the published firms.json; "
                "keeping the existing archive and applying re-registrations only",
                flush=True,
            )

    merged = update_from_snapshots(
        current_payload,
        args.archive,
        previous_payload=previous_payload,
        previous_archive_payload=previous_archive_payload,
    )

    if args.backfill:
        active = {crd for firm in firms_from_payload(current_payload) if (crd := crd_of(firm))}
        dropoffs = sitemap_dropoffs(args.repo, active)
        print(f"backfill: {len(dropoffs)} sitemap CRDs absent from the current firm list")
        history = load_json(args.history) if args.history else None
        lookup = (lambda _crd: {}) if args.skip_iapd else fetch_iapd
        filled = backfill_records(active, dropoffs, history, merged, lookup=lookup)
        write_archive(args.archive, filled)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
