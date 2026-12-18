"""Report side datasets that have fallen behind the published firm list.

firms.json is rebuilt on every push to main and monthly (pages.yml). The
other datasets are produced by scripts/refresh_deal_flags.sh on a workstation
and only change when someone commits them. This check compares those
committed files with the firm list GitHub Pages is serving. It does not
download SEC data or rewrite anything.

Allowances, so a source that is quarterly or annual is not flagged just
because the firm list moved:

- follow: brochure flags, ownership, pulse, websites, and the other
  workstation outputs. Stale when generated_at is more than 45 days before
  the firm list. Pulse and private-fund files also carry an as_of quarter;
  that quarter is the last complete period inside the file, so a refresh
  that has not yet closed the next quarter is judged on generated_at.
- form_13f: the reporting period. Expected is the latest quarter-end whose
  45-day filing deadline, plus 21 days for the SEC data set, is on or before
  the firm list.
- form_d: the quarterly data set. Expected is the latest quarter whose end
  was at least 120 days before the firm list, so a set the SEC has not
  published yet is not flagged.
- january: firm_trajectory and firm_growth, from the SEC registered-adviser
  report published each January and stored as that calendar year. Expected
  once 15 February of that year has passed.

Usage:
    python -m etl.dataset_freshness
    python -m etl.dataset_freshness --firms-at 2026-12-16T05:09:30+00:00
"""

from __future__ import annotations

import argparse
import re
import sys
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from pathlib import Path

from etl.config import REPO_ROOT

PAGES_FIRMS_URL = "https://ricksterz.github.io/advisorapp/firms.json"

FOLLOW_LAG = timedelta(days=45)
# Form 13F is due 45 days after quarter-end. The SEC data set of those
# filings trails the deadline; 21 days is the grace before a missing quarter
# counts as stale.
FORM_13F_READY = timedelta(days=45 + 21)
# Form D quarterly data sets are posted well after the quarter closes.
FORM_D_READY = timedelta(days=120)

_HEAD = 8192
_TAIL = 4096


@dataclass(frozen=True)
class Dataset:
    name: str
    path: str
    kind: str
    why: str


# Paths are the committed inputs. Shards are generated at build time and
# carry the same generated_at, so the check reads the source file.
DATASETS: tuple[Dataset, ...] = (
    Dataset("deal_flags", "frontend/public/deal_flags.json", "follow", "brochure scan"),
    Dataset("advisor_bios", "frontend/public/advisor_bios.json", "follow", "brochure scan"),
    Dataset("firm_owners", "frontend/public/firm_owners.json", "follow", "Schedule A/B"),
    Dataset(
        "ownership_changes",
        "frontend/public/ownership_changes.json",
        "follow",
        "Schedule A/B",
    ),
    Dataset(
        "firm_private_funds",
        "frontend/public/firm_private_funds.json",
        "follow",
        "Schedule D 7.B.1",
    ),
    Dataset(
        "private_funds", "frontend/public/private_funds.json", "follow", "Schedule D 7.B.1"
    ),
    Dataset(
        "firm_fund_types",
        "frontend/public/firm_fund_types.json",
        "follow",
        "derived from firm_private_funds",
    ),
    Dataset(
        "service_providers",
        "frontend/public/service_providers.json",
        "follow",
        "Schedule D 7.B.1",
    ),
    Dataset("firm_history", "frontend/public/firm_history.json", "follow", "monthly archives"),
    Dataset("pulse_stats", "frontend/public/pulse_stats.json", "follow", "monthly archives"),
    Dataset(
        "individual_disclosures",
        "frontend/public/individual_disclosures.json",
        "follow",
        "daily IA_INDVL feed",
    ),
    Dataset(
        "advisors", "frontend/data/advisors.json", "follow", "daily IA_INDVL feed"
    ),
    Dataset(
        "firm_disclosures",
        "frontend/data/firm_disclosures.json",
        "follow",
        "monthly disclosure archives",
    ),
    Dataset(
        "website_overrides",
        "frontend/public/website_overrides.json",
        "follow",
        "website recheck",
    ),
    Dataset("favicons", "frontend/public/favicons.json", "follow", "icon recheck"),
    Dataset("form_13f", "frontend/public/form_13f.json", "form_13f", "quarterly 13F data set"),
    Dataset("form_d", "frontend/public/form_d.json", "form_d", "quarterly Form D data set"),
    Dataset(
        "firm_trajectory",
        "frontend/public/firm_trajectory.json",
        "january",
        "January registered-adviser report",
    ),
    Dataset(
        "firm_growth",
        "frontend/public/firm_growth.json",
        "january",
        "January registered-adviser report",
    ),
)


@dataclass(frozen=True)
class Finding:
    name: str
    path: str
    kind: str
    why: str
    observed: str
    expected: str
    stale: bool
    detail: str


def parse_generated_at(text: str) -> datetime:
    """generated_at from a firms.json prefix or a full timestamp."""
    match = re.search(r'"generated_at"\s*:\s*"([^"]+)"', text)
    raw = match.group(1) if match else text.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    parsed = datetime.fromisoformat(raw)
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=UTC)
    return parsed.astimezone(UTC)


def fetch_firms_generated_at(url: str) -> datetime:
    """Read generated_at from the start of the published firm list.

    The file is about 12 MB and one line; the timestamp is the first field,
    so the rest is not downloaded.
    """
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": (
                "Open Disclosure dataset freshness (github.com/ricksterz/advisorapp)"
            )
        },
    )
    # URL is the Pages firm list constant, not user input.
    with urllib.request.urlopen(request, timeout=60) as resp:  # nosec B310
        prefix = resp.read(256).decode("utf-8", "replace")
    return parse_generated_at(prefix)


def _parts(path: Path) -> tuple[str, str]:
    size = path.stat().st_size
    with path.open("rb") as fh:
        head = fh.read(_HEAD).decode("utf-8", "replace")
        tail = ""
        if size > _HEAD:
            fh.seek(max(0, size - _TAIL))
            tail = fh.read(_TAIL).decode("utf-8", "replace")
    return head, tail


def _field(head: str, tail: str, pattern: str) -> str | None:
    # Header first. firm_history.json puts generated_at after the firms
    # blob, so a miss in the head falls through to the tail. A match in a
    # biography at the end of the file cannot override a header field.
    match = re.search(pattern, head)
    if match:
        return match.group(1)
    match = re.search(pattern, tail)
    return match.group(1) if match else None


def quarter_end(year: int, quarter: int) -> date:
    month_day = {1: (3, 31), 2: (6, 30), 3: (9, 30), 4: (12, 31)}
    month, day = month_day[quarter]
    return date(year, month, day)


def recent_quarter_ends(day: date, count: int = 8) -> list[date]:
    """Quarter-ends on or before `day`, newest first."""
    year = day.year
    quarter = (day.month - 1) // 3 + 1
    ends: list[date] = []
    for _ in range(count + 4):
        end = quarter_end(year, quarter)
        if end <= day:
            ends.append(end)
        if len(ends) == count:
            break
        quarter -= 1
        if quarter == 0:
            quarter = 4
            year -= 1
    return ends


def expected_13f_period(firms_on: date) -> date:
    for end in recent_quarter_ends(firms_on):
        if end + FORM_13F_READY <= firms_on:
            return end
    raise RuntimeError(f"no 13F quarter is due by {firms_on}")


def expected_form_d(firms_on: date) -> tuple[int, int]:
    for end in recent_quarter_ends(firms_on):
        if end + FORM_D_READY <= firms_on:
            return end.year, (end.month - 1) // 3 + 1
    raise RuntimeError(f"no Form D quarter is due by {firms_on}")


def expected_january_year(firms_on: date) -> int:
    if (firms_on.month, firms_on.day) >= (2, 15):
        return firms_on.year
    return firms_on.year - 1


def _parse_form_d(raw: str) -> tuple[int, int] | None:
    quarter = re.fullmatch(r"(\d{4})Q([1-4])", raw)
    if quarter:
        return int(quarter.group(1)), int(quarter.group(2))
    try:
        day = date.fromisoformat(raw[:10])
    except ValueError:
        return None
    return day.year, (day.month - 1) // 3 + 1


def _fmt_quarter(year: int, quarter: int) -> str:
    return f"{year}Q{quarter}"


def assess(root: Path, firms_at: datetime) -> list[Finding]:
    firms_on = firms_at.astimezone(UTC).date()
    findings: list[Finding] = []
    for spec in DATASETS:
        path = root / spec.path
        if not path.is_file():
            findings.append(
                Finding(
                    spec.name,
                    spec.path,
                    spec.kind,
                    spec.why,
                    "missing",
                    _expected_label(spec.kind, firms_on),
                    True,
                    "file is not in the repo",
                )
            )
            continue
        findings.append(_judge(spec, path, firms_at, firms_on))
    return findings


def _expected_label(kind: str, firms_on: date) -> str:
    if kind == "follow":
        return f"generated within {FOLLOW_LAG.days} days"
    if kind == "form_13f":
        return f"period {expected_13f_period(firms_on).isoformat()} or later"
    if kind == "form_d":
        year, quarter = expected_form_d(firms_on)
        return f"{_fmt_quarter(year, quarter)} or later"
    if kind == "january":
        return f"through {expected_january_year(firms_on)}"
    raise ValueError(kind)


def _judge(spec: Dataset, path: Path, firms_at: datetime, firms_on: date) -> Finding:
    head, tail = _parts(path)
    expected = _expected_label(spec.kind, firms_on)
    if spec.kind == "follow":
        raw = _field(head, tail, r'"generated_at"\s*:\s*"([^"]+)"')
        if raw is None:
            return _unread(spec, expected, "no generated_at")
        generated = parse_generated_at(raw)
        stale = firms_at - generated > FOLLOW_LAG
        return Finding(
            spec.name,
            spec.path,
            spec.kind,
            spec.why,
            generated.date().isoformat(),
            expected,
            stale,
            f"generated_at {generated.isoformat()}",
        )
    if spec.kind == "form_13f":
        raw = _field(head, tail, r'"period"\s*:\s*"([^"]+)"')
        if raw is None:
            return _unread(spec, expected, "no period")
        try:
            period = date.fromisoformat(raw[:10])
        except ValueError:
            return _unread(spec, expected, f"unreadable period {raw}")
        stale = period < expected_13f_period(firms_on)
        return Finding(
            spec.name, spec.path, spec.kind, spec.why, period.isoformat(), expected, stale, spec.why
        )
    if spec.kind == "form_d":
        raw = _field(head, tail, r'"as_of"\s*:\s*"([^"]+)"')
        parsed = _parse_form_d(raw) if raw else None
        if parsed is None:
            return _unread(spec, expected, "no as_of quarter")
        stale = parsed < expected_form_d(firms_on)
        return Finding(
            spec.name,
            spec.path,
            spec.kind,
            spec.why,
            _fmt_quarter(*parsed),
            expected,
            stale,
            spec.why,
        )
    if spec.kind != "january":
        raise ValueError(spec.kind)
    raw_year = _field(head, tail, r'"end_year"\s*:\s*(\d+)')
    if raw_year is None:
        years = _field(head, tail, r'"years"\s*:\s*\[([0-9,\s]+)\]')
        if years:
            raw_year = str(max(int(part) for part in years.split(",") if part.strip()))
    if raw_year is None:
        return _unread(spec, expected, "no end_year or years")
    year = int(raw_year)
    stale = year < expected_january_year(firms_on)
    return Finding(
        spec.name, spec.path, spec.kind, spec.why, str(year), expected, stale, spec.why
    )


def _unread(spec: Dataset, expected: str, detail: str) -> Finding:
    return Finding(spec.name, spec.path, spec.kind, spec.why, "unreadable", expected, True, detail)


def render(findings: list[Finding], firms_at: datetime, source: str) -> str:
    stale = [item for item in findings if item.stale]
    lines = [
        "# Dataset freshness",
        "",
        f"Firm list: {firms_at.isoformat()} ({source}).",
        "",
        (
            "Side datasets are the committed files `scripts/refresh_deal_flags.sh` "
            "writes. This check does not refresh them. A dataset is behind when "
            "its clock is past the allowance for its source:"
        ),
        "",
        (
            f"- Workstation outputs (brochure flags, ownership, pulse, websites, "
            f"disclosures): generated_at more than {FOLLOW_LAG.days} days before "
            "the firm list. Quarterly as_of fields inside those files are the "
            "last complete period, not the refresh date."
        ),
        (
            f"- Form 13F: reporting period older than the latest quarter whose "
            f"filing deadline plus data-set grace ({FORM_13F_READY.days} days "
            "after quarter-end) has passed."
        ),
        (
            f"- Form D: data-set quarter older than the latest quarter that ended "
            f"at least {FORM_D_READY.days} days before the firm list."
        ),
        (
            "- January trajectory and growth reports: end year older than the "
            "latest January report, which counts as expected from 15 February."
        ),
        "",
        f"{len(stale)} of {len(findings)} datasets are behind.",
        "",
        "| Dataset | Source | Observed | Expected | Status |",
        "| --- | --- | --- | --- | --- |",
    ]
    for item in findings:
        status = "behind" if item.stale else "current"
        lines.append(
            f"| {item.name} | {item.why} | {item.observed} | {item.expected} | {status} |"
        )
    if stale:
        lines.extend(
            [
                "",
                (
                    "Refresh on a workstation with `scripts/refresh_deal_flags.sh` "
                    "and open a pull request. Do not commit a refresh from CI."
                ),
            ]
        )
    lines.append("")
    return "\n".join(lines)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--root", type=Path, default=REPO_ROOT)
    parser.add_argument("--firms-url", default=PAGES_FIRMS_URL)
    parser.add_argument(
        "--firms-at",
        default=None,
        help="ISO timestamp of the firm list; skips the fetch (tests and reruns)",
    )
    parser.add_argument(
        "--markdown",
        type=Path,
        default=None,
        help="also write the report here",
    )
    args = parser.parse_args(argv)

    if args.firms_at:
        firms_at = parse_generated_at(args.firms_at)
        source = "--firms-at"
    else:
        try:
            firms_at = fetch_firms_generated_at(args.firms_url)
        except (OSError, ValueError, urllib.error.URLError) as exc:
            message = f"error: could not read the firm list at {args.firms_url}: {exc}\n"
            print(message, file=sys.stderr)
            if args.markdown:
                args.markdown.write_text(f"# Dataset freshness\n\n{message}")
            return 2
        source = args.firms_url

    findings = assess(args.root, firms_at)
    report = render(findings, firms_at, source)
    print(report)
    if args.markdown:
        args.markdown.write_text(report)
    return 1 if any(item.stale for item in findings) else 0


if __name__ == "__main__":
    raise SystemExit(main())
