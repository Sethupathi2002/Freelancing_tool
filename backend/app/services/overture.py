"""Business search via Overture Maps' open Places dataset.

No API key, no rate limit — it's bulk open data (backed by Amazon, Meta,
Microsoft, TomTom) queried directly off public cloud storage. Overture
already merges in OpenStreetMap data plus Meta/Microsoft business-page data,
which gives it far denser coverage than querying OSM alone, including a
direct `emails` field that OSM rarely has.
"""
import asyncio
import logging
import math

import overturemaps.core as ov_core
from overturemaps.models import BBox

logger = logging.getLogger(__name__)

# Only pull the columns we actually use — the full place record also carries
# heavy per-source provenance metadata that roughly quadruples transfer time.
_COLUMNS = ["names", "categories", "websites", "emails", "addresses", "bbox"]

_METERS_PER_DEGREE_LAT = 111_320

# Overture is queried straight off S3; an occasional stalled connection shouldn't be
# able to freeze an unattended multi-day campaign on one tile. Bound every query hard,
# and treat a timeout as "found nothing here" rather than letting it hang indefinitely.
_QUERY_TIMEOUT_S = 90
_S3_CONNECT_TIMEOUT_S = 15
_S3_REQUEST_TIMEOUT_S = 30

TYPE_KEYWORDS: dict[str, list[str]] = {
    # Order matters for categorize() (first bucket whose keywords match wins) — more
    # specific buckets go first so e.g. "coffee shop" hits restaurant's "coffee" before
    # shop's generic "shop"/"market" substrings, which appear inside lots of other
    # categories (grocery/flea/fish market, print/body/coffee shop, etc). `shop` is
    # deliberately last, as the catch-all retail bucket. Doesn't affect the plain search
    # type filter (_matches_type), which only checks one bucket's own keywords, not order.
    "restaurant": ["restaurant", "cafe", "coffee", "bar", "pub", "bakery", "fast_food", "diner", "bistro"],
    "health": ["hospital", "clinic", "pharmacy", "dentist", "doctor", "medical", "veterinar", "health"],
    "office": [
        "office", "agency", "consulting", "corporate", "financial", "insurance",
        "real_estate", "law", "accounting", "bank",
    ],
    "hotel": ["hotel", "motel", "lodging", "hostel", "resort", "inn"],
    "education": ["school", "college", "university", "education", "academy"],
    "shop": ["shop", "store", "retail", "boutique", "market", "grocery", "supermarket"],
}


def _bbox_from_radius(lat: float, lon: float, radius_m: float) -> BBox:
    lat_delta = radius_m / _METERS_PER_DEGREE_LAT
    lon_delta = radius_m / (_METERS_PER_DEGREE_LAT * max(math.cos(math.radians(lat)), 0.01))
    return BBox(xmin=lon - lon_delta, ymin=lat - lat_delta, xmax=lon + lon_delta, ymax=lat + lat_delta)


def _category_text(categories: dict | None) -> str:
    if not categories:
        return ""
    parts = [categories.get("primary") or ""]
    parts.extend(categories.get("alternate") or [])
    return " ".join(parts).lower()


def _matches_type(categories: dict | None, type_key: str) -> bool:
    keywords = TYPE_KEYWORDS.get(type_key)
    if not keywords:
        return True  # "all" (or an unrecognized type key): no filtering
    return any(kw in _category_text(categories) for kw in keywords)


def _address_text(addresses: list | None) -> str:
    if not addresses:
        return ""
    a = addresses[0]
    parts = [a.get("freeform"), a.get("locality"), a.get("region")]
    return ", ".join(p for p in parts if p)


def categorize(category_primary: str | None) -> str:
    """Bucket a raw Overture category string into one of TYPE_KEYWORDS' keys, or 'other'."""
    text = (category_primary or "").lower()
    for key, keywords in TYPE_KEYWORDS.items():
        if any(kw in text for kw in keywords):
            return key
    return "other"


def _query_sync_bbox(bbox: BBox, type_key: str, limit: int) -> list[dict]:
    # `_prepare_query` is the package's internal dataset+filter resolver; the public
    # `record_batch_reader` wraps it but always pulls every column, which is what
    # makes the naive approach slow — this reuses the same resolution logic while
    # letting us project columns and stop early once we have enough matches.
    dataset, filter_expr = ov_core._prepare_query(
        "place", bbox=bbox, connect_timeout=_S3_CONNECT_TIMEOUT_S, request_timeout=_S3_REQUEST_TIMEOUT_S
    )
    if dataset is None:
        return []

    results = []
    for batch in dataset.to_batches(filter=filter_expr, columns=_COLUMNS):
        for row in batch.to_pylist():
            categories = row.get("categories")
            if not _matches_type(categories, type_key):
                continue

            names = row.get("names") or {}
            name = names.get("primary") or "Unnamed business"

            websites = row.get("websites") or []
            emails = row.get("emails") or []
            bbox_field = row.get("bbox") or {}
            plat = ((bbox_field.get("ymin") or 0) + (bbox_field.get("ymax") or 0)) / 2
            plon = ((bbox_field.get("xmin") or 0) + (bbox_field.get("xmax") or 0)) / 2

            results.append(
                {
                    "name": name,
                    "category": (categories or {}).get("primary", "business").replace("_", " "),
                    "website": websites[0].strip() if websites else None,
                    "address": _address_text(row.get("addresses")),
                    "lat": plat,
                    "lon": plon,
                    "source_email": emails[0].strip().lower() if emails else None,
                }
            )
            if len(results) >= limit:
                return results
    return results


async def _query_once(bbox: BBox, type_key: str, limit: int) -> list[dict] | None:
    """One bounded attempt. Returns None (rather than raising) on timeout so the
    caller can distinguish "timed out" from "queried fine, found nothing" — those
    used to be conflated, which made a network hiccup look identical to a
    genuinely empty area in the campaign's results and activity log."""
    loop = asyncio.get_running_loop()
    try:
        return await asyncio.wait_for(
            loop.run_in_executor(None, _query_sync_bbox, bbox, type_key, limit), timeout=_QUERY_TIMEOUT_S
        )
    except asyncio.TimeoutError:
        return None


async def search_places_in_bbox(bbox: BBox, type_key: str, limit: int) -> tuple[list[dict], bool]:
    """Queried straight off S3 for the campaign runner's quadtree tiling (tiles are
    quadrant splits, not circles). An occasional stalled S3 connection is a real,
    observed failure mode — without a hard bound, a single unlucky tile could hang
    an unattended multi-day campaign indefinitely.

    One retry is attempted before giving up, since most stalls are a transient
    blip that clears within a minute; the underlying thread from an abandoned
    attempt is leaked (Python can't forcibly kill it), an acceptable trade for
    keeping the campaign moving. Returns (results, timed_out) — timed_out is True
    only if BOTH attempts failed, so the caller can tell the difference between
    "this tile is really empty" and "the search failed here" instead of treating
    the two identically.
    """
    result = await _query_once(bbox, type_key, limit)
    if result is not None:
        return result, False

    logger.warning("Overture query timed out after %ss for bbox %s — retrying once.", _QUERY_TIMEOUT_S, bbox.as_dict())
    result = await _query_once(bbox, type_key, limit)
    if result is not None:
        return result, False

    logger.warning("Overture query timed out again for bbox %s — giving up on this tile.", bbox.as_dict())
    return [], True
