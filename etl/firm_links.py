"""Internal links among firm pages and crawlable state hub pages.

Firm profiles used to link only to tools on the same CRD. Crawlers (and
readers) had no path from one adviser to another except the sitemap, which
is a poor substitute for in-page links when Search Console is deciding
whether a templated URL is worth indexing.

This module picks, for each firm:

  * similar firms — same business-model segment, nearest regulatory AUM
  * firms with similar AUM — nearest AUM regardless of segment
  * other advisers in the same state (or, when the filing has no US state,
    the same country)

Every target is an active CRD from firms.json or an archived CRD that the
site serves as HTTP 200. Unknown CRDs are never linked.

Hub pages live at /advisers, /advisers/<state>, /advisers/city/<slug> and
/advisers/aum/<band>, paginated as .../page/N when a list is long. Stdlib
only: this runs on the Cloudflare build image's stock python3.
"""

from __future__ import annotations

import json
import re
from collections import Counter, defaultdict
from pathlib import Path

from etl.firm_prerender import name_of, segment

# USPS abbreviations used on Form ADV Item 1.F, plus DC and territories that
# appear in the SEC feed. Unknown codes fall back to the code itself.
STATE_NAMES = {
    "AL": "Alabama",
    "AK": "Alaska",
    "AZ": "Arizona",
    "AR": "Arkansas",
    "CA": "California",
    "CO": "Colorado",
    "CT": "Connecticut",
    "DE": "Delaware",
    "DC": "District of Columbia",
    "FL": "Florida",
    "GA": "Georgia",
    "HI": "Hawaii",
    "ID": "Idaho",
    "IL": "Illinois",
    "IN": "Indiana",
    "IA": "Iowa",
    "KS": "Kansas",
    "KY": "Kentucky",
    "LA": "Louisiana",
    "ME": "Maine",
    "MD": "Maryland",
    "MA": "Massachusetts",
    "MI": "Michigan",
    "MN": "Minnesota",
    "MS": "Mississippi",
    "MO": "Missouri",
    "MT": "Montana",
    "NE": "Nebraska",
    "NV": "Nevada",
    "NH": "New Hampshire",
    "NJ": "New Jersey",
    "NM": "New Mexico",
    "NY": "New York",
    "NC": "North Carolina",
    "ND": "North Dakota",
    "OH": "Ohio",
    "OK": "Oklahoma",
    "OR": "Oregon",
    "PA": "Pennsylvania",
    "RI": "Rhode Island",
    "SC": "South Carolina",
    "SD": "South Dakota",
    "TN": "Tennessee",
    "TX": "Texas",
    "UT": "Utah",
    "VT": "Vermont",
    "VA": "Virginia",
    "WA": "Washington",
    "WV": "West Virginia",
    "WI": "Wisconsin",
    "WY": "Wyoming",
    "PR": "Puerto Rico",
    "GU": "Guam",
    "VI": "U.S. Virgin Islands",
    "AS": "American Samoa",
    "MP": "Northern Mariana Islands",
}

SIMILAR_LIMIT = 6
SIMILAR_AUM_LIMIT = 6
STATE_LIMIT = 8
CITY_LIMIT = 6
OTHER_SLUG = "other"
PAGE_SIZE = 200
CITY_HUB_MIN = 10

# Same bands the firm page uses for peer comparisons (frontend/src/leverage.js).
AUM_BANDS = (
    ("under-250m", "under $250M", 0.0, 2.5e8),
    ("250m-1b", "$250M–$1B", 2.5e8, 1e9),
    ("1b-5b", "$1B–$5B", 1e9, 5e9),
    ("5b-25b", "$5B–$25B", 5e9, 2.5e10),
    ("25b-plus", "$25B+", 2.5e10, float("inf")),
)


def state_name(code: str | None) -> str | None:
    if not code:
        return None
    return STATE_NAMES.get(code.upper(), code)


def location_label(firm: dict) -> str | None:
    if firm.get("state"):
        return state_name(firm["state"])
    return firm.get("country") or None


def hub_slug(firm: dict) -> str | None:
    if firm.get("state"):
        return str(firm["state"]).lower()
    if firm.get("country"):
        return OTHER_SLUG
    return None


def hub_path(slug: str, page: int = 1) -> str:
    base = f"/advisers/{slug}"
    return base if page <= 1 else f"{base}/page/{page}"


def city_slug(city: str, state: str | None) -> str:
    raw = f"{city}-{state or 'xx'}".lower()
    return re.sub(r"[^a-z0-9]+", "-", raw).strip("-")


def aum_band(firm: dict) -> tuple[str, str] | None:
    aum = _aum(firm)
    if aum is None:
        return None
    for slug, label, low, high in AUM_BANDS:
        if low <= aum < high:
            return slug, label
    return None


def enrich_cities(firms: list[dict], advisors_path: Path | None) -> None:
    """Fill missing city from the modal office city of the firm's advisers.

    firms.json does not carry Item 1.F city until the next export. The
    committed adviser index does, so prerender can still unique titles and
    build city hubs before that refresh.
    """
    if not advisors_path or not advisors_path.is_file():
        return
    if all(firm.get("city") for firm in firms):
        return
    try:
        people = json.loads(advisors_path.read_text()).get("people") or []
    except (OSError, json.JSONDecodeError, AttributeError):
        return
    votes: dict[int, list[tuple[str, str | None]]] = defaultdict(list)
    for person in people:
        if not isinstance(person, list) or len(person) < 5:
            continue
        city, state = person[3], person[4]
        if not city:
            continue
        for crd in person[2] or []:
            try:
                votes[int(crd)].append((str(city), str(state).upper() if state else None))
            except (TypeError, ValueError):
                continue
    for firm in firms:
        if firm.get("city"):
            continue
        crd = _crd(firm)
        if crd is None:
            continue
        pool = votes.get(crd) or []
        if firm.get("state"):
            same = [city for city, state in pool if state == str(firm["state"]).upper()]
            pool_cities = same or [city for city, _ in pool]
        else:
            pool_cities = [city for city, _ in pool]
        if pool_cities:
            firm["city"] = Counter(pool_cities).most_common(1)[0][0]


def _crd(firm: dict) -> int | None:
    try:
        return int(firm["crd"])
    except (KeyError, TypeError, ValueError):
        return None


def _aum(firm: dict) -> float | None:
    value = firm.get("aum_total")
    if value is None:
        return None
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _segment_id(firm: dict) -> str:
    seg = segment(firm)
    return seg[0] if seg else "unknown"


def _link_record(firm: dict) -> dict:
    return {
        "crd": int(firm["crd"]),
        "name": name_of(firm),
        "aum_total": firm.get("aum_total"),
        "state": firm.get("state"),
        "country": firm.get("country"),
    }


def _nearest(sorted_firms: list[dict], crd: int, limit: int, exclude: set[int]) -> list[dict]:
    """Nearest AUM neighbours of `crd` in a list already sorted by AUM."""
    if not sorted_firms or limit <= 0:
        return []
    index = next((i for i, firm in enumerate(sorted_firms) if int(firm["crd"]) == crd), None)
    if index is None:
        # Archived (or otherwise absent) firm: pick the closest AUM among the list.
        return []
    out = []
    left, right = index - 1, index + 1
    while len(out) < limit and (left >= 0 or right < len(sorted_firms)):
        take_left = left >= 0
        take_right = right < len(sorted_firms)
        if take_left and take_right:
            left_gap = abs((_aum(sorted_firms[left]) or 0) - (_aum(sorted_firms[index]) or 0))
            right_gap = abs((_aum(sorted_firms[right]) or 0) - (_aum(sorted_firms[index]) or 0))
            pick_left = left_gap <= right_gap
        else:
            pick_left = take_left
        candidate = sorted_firms[left] if pick_left else sorted_firms[right]
        if pick_left:
            left -= 1
        else:
            right += 1
        other = int(candidate["crd"])
        if other == crd or other in exclude:
            continue
        out.append(candidate)
    return out


def _nearest_to_aum(sorted_firms: list[dict], aum: float | None, crd: int, limit: int, exclude: set[int]) -> list[dict]:
    """Closest AUM neighbours when `crd` itself is not in `sorted_firms`."""
    if aum is None or not sorted_firms or limit <= 0:
        return []
    ranked = sorted(
        (firm for firm in sorted_firms if int(firm["crd"]) != crd and int(firm["crd"]) not in exclude),
        key=lambda firm: (abs((_aum(firm) or 0) - aum), int(firm["crd"])),
    )
    return ranked[:limit]


class LinkIndex:
    """Precomputed neighbour lists. Built once per generate() call."""

    def __init__(self, active: list[dict], archived: list[dict] | None = None):
        self.allowed: set[int] = set()
        self.active_by_crd: dict[int, dict] = {}
        self.archived_by_crd: dict[int, dict] = {}
        for firm in active:
            crd = _crd(firm)
            if crd is None:
                continue
            self.allowed.add(crd)
            self.active_by_crd[crd] = firm
        for firm in archived or []:
            crd = _crd(firm)
            if crd is None or crd in self.active_by_crd:
                continue
            self.allowed.add(crd)
            self.archived_by_crd[crd] = firm

        self.by_segment: dict[str, list[dict]] = defaultdict(list)
        self.by_state: dict[str, list[dict]] = defaultdict(list)
        self.by_country_other: list[dict] = []
        with_aum: list[dict] = []
        for firm in self.active_by_crd.values():
            self.by_segment[_segment_id(firm)].append(firm)
            slug = hub_slug(firm)
            if firm.get("state"):
                self.by_state[str(firm["state"]).upper()].append(firm)
            elif slug == OTHER_SLUG:
                self.by_country_other.append(firm)
            if _aum(firm) is not None:
                with_aum.append(firm)

        def by_aum(firms: list[dict]) -> list[dict]:
            return sorted(firms, key=lambda firm: (_aum(firm) or 0, int(firm["crd"])))

        self.by_segment = {key: by_aum(firms) for key, firms in self.by_segment.items()}
        self.by_state = {key: by_aum(firms) for key, firms in self.by_state.items()}
        self.by_country_other = by_aum(self.by_country_other)
        self.with_aum = by_aum(with_aum)

        rank = lambda firms: sorted(firms, key=lambda firm: (-(_aum(firm) or 0), name_of(firm), int(firm["crd"])))
        self.hubs: dict[str, list[dict]] = {}
        for code, firms in self.by_state.items():
            self.hubs[code.lower()] = rank(firms)
        if self.by_country_other:
            self.hubs[OTHER_SLUG] = rank(self.by_country_other)

        by_city: dict[str, list[dict]] = defaultdict(list)
        for firm in self.active_by_crd.values():
            if firm.get("city"):
                by_city[city_slug(firm["city"], firm.get("state"))].append(firm)
        self.city_hubs = {
            slug: rank(group) for slug, group in by_city.items() if len(group) >= CITY_HUB_MIN
        }

        by_band: dict[str, list[dict]] = defaultdict(list)
        for firm in self.active_by_crd.values():
            band = aum_band(firm)
            if band:
                by_band[band[0]].append(firm)
        self.aum_hubs = {slug: rank(group) for slug, group in by_band.items()}

    def related(self, firm: dict) -> dict:
        crd = _crd(firm)
        if crd is None:
            return {
                "similar": [],
                "similar_aum": [],
                "same_city": [],
                "same_location": [],
                "hub": None,
                "city_hub": None,
                "aum_hub": None,
            }
        exclude = {crd}
        similar = self._similar(firm, exclude)
        exclude.update(int(item["crd"]) for item in similar)
        similar_aum = self._similar_aum(firm, exclude)
        exclude.update(int(item["crd"]) for item in similar_aum)
        same_city = self._same_city(firm, exclude)
        exclude.update(int(item["crd"]) for item in same_city)
        same_location = self._same_location(firm, exclude)
        slug = hub_slug(firm)
        hub = None
        if slug and slug in self.hubs:
            hub = {
                "slug": slug,
                "path": hub_path(slug),
                "label": (
                    f"Advisers in {state_name(firm.get('state'))}"
                    if firm.get("state")
                    else "Advisers outside the United States"
                ),
            }
        city_hub = None
        if firm.get("city"):
            cslug = city_slug(firm["city"], firm.get("state"))
            if cslug in self.city_hubs:
                city_hub = {
                    "slug": cslug,
                    "path": f"/advisers/city/{cslug}",
                    "label": f"Advisers in {firm['city']}",
                }
        band = aum_band(firm)
        aum_hub = None
        if band and band[0] in self.aum_hubs:
            aum_hub = {
                "slug": band[0],
                "path": f"/advisers/aum/{band[0]}",
                "label": f"Advisers with {band[1]} AUM",
            }
        allowed = self.allowed
        return {
            "similar": [_link_record(item) for item in similar if int(item["crd"]) in allowed],
            "similar_aum": [_link_record(item) for item in similar_aum if int(item["crd"]) in allowed],
            "same_city": [_link_record(item) for item in same_city if int(item["crd"]) in allowed],
            "same_location": [_link_record(item) for item in same_location if int(item["crd"]) in allowed],
            "hub": hub,
            "city_hub": city_hub,
            "aum_hub": aum_hub,
        }

    def _similar(self, firm: dict, exclude: set[int]) -> list[dict]:
        crd = int(firm["crd"])
        group = self.by_segment.get(_segment_id(firm), [])
        if crd in self.active_by_crd:
            found = _nearest(group, crd, SIMILAR_LIMIT, exclude)
        else:
            found = _nearest_to_aum(group, _aum(firm), crd, SIMILAR_LIMIT, exclude)
        return found

    def _similar_aum(self, firm: dict, exclude: set[int]) -> list[dict]:
        crd = int(firm["crd"])
        if crd in self.active_by_crd:
            return _nearest(self.with_aum, crd, SIMILAR_AUM_LIMIT, exclude)
        return _nearest_to_aum(self.with_aum, _aum(firm), crd, SIMILAR_AUM_LIMIT, exclude)

    def _same_location(self, firm: dict, exclude: set[int]) -> list[dict]:
        crd = int(firm["crd"])
        if firm.get("state"):
            group = self.by_state.get(str(firm["state"]).upper(), [])
        elif firm.get("country"):
            group = self.by_country_other
        else:
            return []
        if crd in self.active_by_crd:
            found = _nearest(group, crd, STATE_LIMIT, exclude)
        else:
            found = _nearest_to_aum(group, _aum(firm), crd, STATE_LIMIT, exclude)
            if not found:
                found = [item for item in group if int(item["crd"]) not in exclude][:STATE_LIMIT]
        return found

    def _same_city(self, firm: dict, exclude: set[int]) -> list[dict]:
        if not firm.get("city"):
            return []
        slug = city_slug(firm["city"], firm.get("state"))
        group = self.city_hubs.get(slug) or [
            item
            for item in self.active_by_crd.values()
            if item.get("city") == firm.get("city") and item.get("state") == firm.get("state")
        ]
        group = sorted(group, key=lambda item: (_aum(item) or 0, int(item["crd"])))
        crd = int(firm["crd"])
        if crd in self.active_by_crd and any(int(item["crd"]) == crd for item in group):
            return _nearest(group, crd, CITY_LIMIT, exclude)
        return _nearest_to_aum(group, _aum(firm), crd, CITY_LIMIT, exclude)

    def hub_pages(self) -> list[dict]:
        pages = []
        for slug, firms in sorted(self.hubs.items(), key=lambda item: (item[0] == OTHER_SLUG, item[0])):
            if slug == OTHER_SLUG:
                title = "Advisers outside the United States"
                loc = "outside the United States, or with no US state on the filing"
            else:
                title = f"Advisers in {state_name(slug.upper())}"
                loc = state_name(slug.upper())
            pages.extend(self._paginate("state", slug, f"/advisers/{slug}", title, loc, firms))
        return pages

    def city_pages(self) -> list[dict]:
        pages = []
        for slug, firms in sorted(self.city_hubs.items()):
            city = firms[0].get("city") or slug
            state = firms[0].get("state")
            title = f"Advisers in {city}" + (f", {state}" if state else "")
            pages.extend(self._paginate("city", slug, f"/advisers/city/{slug}", title, city, firms))
        return pages

    def aum_pages(self) -> list[dict]:
        pages = []
        labels = {slug: label for slug, label, *_ in AUM_BANDS}
        for slug, _label, *_ in AUM_BANDS:
            firms = self.aum_hubs.get(slug) or []
            if not firms:
                continue
            title = f"Advisers with {labels[slug]} AUM"
            pages.extend(self._paginate("aum", slug, f"/advisers/aum/{slug}", title, labels[slug], firms))
        return pages

    def _paginate(self, kind: str, slug: str, base: str, title: str, location: str, firms: list[dict]) -> list[dict]:
        total = len(firms)
        pages = max(1, (total + PAGE_SIZE - 1) // PAGE_SIZE)
        out = []
        for page in range(1, pages + 1):
            start = (page - 1) * PAGE_SIZE
            path = base if page == 1 else f"{base}/page/{page}"
            page_title = title if page == 1 else f"{title} · page {page}"
            out.append(
                {
                    "kind": kind,
                    "slug": slug,
                    "path": path,
                    "base": base,
                    "title": page_title,
                    "hub_title": title,
                    "location": location,
                    "firms": firms[start : start + PAGE_SIZE],
                    "page": page,
                    "pages": pages,
                    "total": total,
                }
            )
        return out

    def sitemap_paths(self) -> list[str]:
        paths = ["/advisers"]
        for page in [*self.hub_pages(), *self.city_pages(), *self.aum_pages()]:
            paths.append(page["path"])
        return paths

    def featured_firms(self, limit: int = 12) -> list[dict]:
        ranked = sorted(
            self.active_by_crd.values(),
            key=lambda firm: (-(_aum(firm) or 0), int(firm["crd"])),
        )
        return ranked[:limit]
