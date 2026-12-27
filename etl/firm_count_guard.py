"""Block a Pages deploy when the firm list collapses versus production.

The monthly GitHub Pages refresh writes ``firms.json``, and the production
worker serves that file on open-disclosure.com. A broken SEC fetch used to
fall back to the 3-firm sample fixture; a truncated feed can still parse
thousands of firms under ``recover=True``. Either path would overwrite the
live list unless the new count is checked against what is already published.

Usage:
    python -m etl.firm_count_guard --firms-json frontend/public/firms.json
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

# Existing floor: real bulk data is thousands of firms. A tiny count is a
# broken mapping, the sample fixture, or the wrong file.
MIN_FIRM_COUNT = 1000

# Used when the live published count cannot be read. High enough that a
# truncated feed or the sample fixture still fails; close to the current
# production list so a fetch miss does not weaken the regression check.
SAFE_BASELINE = 17000

# Month-to-month SEC adviser churn is far smaller than this. A drop past
# 5% is treated as a collapsed feed, not ordinary deregistration.
MAX_DECLINE_RATIO = 0.05

PAGES_FIRMS_URL = "https://ricksterz.github.io/advisorapp/firms.json"
PRODUCTION_FIRMS_URL = "https://open-disclosure.com/firms.json"
PUBLISHED_URLS = (PAGES_FIRMS_URL, PRODUCTION_FIRMS_URL)

_COUNT_RE = re.compile(r'"count"\s*:\s*(\d+)')
_PREFIX_BYTES = 512
_USER_AGENT = "Open Disclosure firm-count guard (github.com/ricksterz/advisorapp)"


def parse_count_prefix(text: str) -> int | None:
    """Firm count from the start of a firms.json payload."""
    match = _COUNT_RE.search(text)
    return int(match.group(1)) if match else None


def fetch_published_count(url: str, timeout: int = 60) -> int | None:
    """Read ``count`` from the published firm list without downloading it all.

    The file is one line and about 12 MB; ``count`` is the second field.
    Returns None when the URL is unreachable or the prefix has no count.
    """
    request = urllib.request.Request(url, headers={"User-Agent": _USER_AGENT})
    try:
        # URLs are the Pages / production firm-list constants, not user input.
        with urllib.request.urlopen(request, timeout=timeout) as resp:  # nosec B310
            prefix = resp.read(_PREFIX_BYTES).decode("utf-8", "replace")
    except (OSError, urllib.error.URLError, TimeoutError, ValueError):
        return None
    count = parse_count_prefix(prefix)
    if count is None or count < MIN_FIRM_COUNT:
        # A 3-firm sample (or any sub-floor list) is not a usable baseline:
        # treating it as published would lock in a previous bad deploy.
        return None
    return count


def published_baseline(
    urls: tuple[str, ...] = PUBLISHED_URLS,
    fetch=fetch_published_count,
) -> tuple[int, str]:
    """Highest usable live count, or the safe baseline if none can be read."""
    found: list[tuple[int, str]] = []
    for url in urls:
        count = fetch(url)
        if count is not None:
            found.append((count, url))
    if not found:
        return SAFE_BASELINE, "safe baseline"
    count, url = max(found, key=lambda item: item[0])
    # Never let a live count below the safe baseline weaken the guard.
    if count < SAFE_BASELINE:
        return SAFE_BASELINE, f"safe baseline (live count {count} from {url} is below it)"
    return count, url


def minimum_allowed(baseline: int) -> int:
    declined = math.floor(baseline * (1 - MAX_DECLINE_RATIO))
    return max(MIN_FIRM_COUNT, declined)


def count_from_firms_json(path: Path) -> int:
    if not path.is_file():
        sys.exit(f"error: {path} not found — export firms.json before the firm-count guard")
    try:
        payload = json.loads(path.read_text())
    except json.JSONDecodeError as exc:
        sys.exit(f"error: {path} is not valid JSON ({exc})")
    firms = payload.get("firms")
    if not isinstance(firms, list):
        sys.exit(f"error: {path} has no firms array")
    listed = len(firms)
    declared = payload.get("count")
    if declared is not None and int(declared) != listed:
        sys.exit(
            f"error: {path} count {declared} does not match {listed} firms in the array"
        )
    return listed


def check_firm_count(new_count: int, baseline: int, baseline_source: str) -> None:
    floor = MIN_FIRM_COUNT
    allowed = minimum_allowed(baseline)
    print(
        f"{new_count} firms generated; baseline {baseline} ({baseline_source}); "
        f"minimum allowed {allowed} (floor {floor}, max decline {MAX_DECLINE_RATIO:.0%})",
        flush=True,
    )
    if new_count < floor:
        sys.exit(
            f"error: only {new_count} firms parsed from bulk data "
            f"(minimum {floor}); refusing to publish"
        )
    if new_count < allowed:
        sys.exit(
            f"error: firm count collapsed from {baseline} ({baseline_source}) "
            f"to {new_count} (minimum allowed {allowed}); refusing to publish"
        )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.split("\n", 1)[0])
    parser.add_argument("--firms-json", type=Path, required=True)
    parser.add_argument(
        "--published-count",
        type=int,
        default=None,
        help="skip the live fetch and use this baseline (tests)",
    )
    parser.add_argument(
        "--published-url",
        action="append",
        default=None,
        help="published firms.json URL; repeatable. Defaults to Pages and production.",
    )
    args = parser.parse_args(argv)

    new_count = count_from_firms_json(args.firms_json)
    if args.published_count is not None:
        baseline, source = args.published_count, "--published-count"
        if baseline < SAFE_BASELINE:
            baseline, source = SAFE_BASELINE, (
                f"safe baseline (--published-count {args.published_count} is below it)"
            )
    else:
        urls = tuple(args.published_url) if args.published_url else PUBLISHED_URLS
        baseline, source = published_baseline(urls)
    check_firm_count(new_count, baseline, source)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
