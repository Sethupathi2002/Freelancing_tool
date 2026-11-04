"""Free business search via OpenStreetMap's Overpass API."""
import httpx

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
USER_AGENT = "FreelanceLeadGeneratorPro/1.0 (local desktop tool)"

_COMMON_AMENITIES = (
    "restaurant|cafe|fast_food|bar|pub|bakery|hospital|clinic|pharmacy|dentist|"
    "doctors|veterinary|bank|school|college|university|car_repair|hairdresser|gym"
)

TYPE_FRAGMENTS = {
    "all": """
      node["shop"](around:{r},{lat},{lon});
      way["shop"](around:{r},{lat},{lon});
      node["office"](around:{r},{lat},{lon});
      way["office"](around:{r},{lat},{lon});
      node["amenity"~"^(%(amenities)s)$"](around:{r},{lat},{lon});
      way["amenity"~"^(%(amenities)s)$"](around:{r},{lat},{lon});
      node["tourism"~"^(hotel|guest_house|hostel)$"](around:{r},{lat},{lon});
      way["tourism"~"^(hotel|guest_house|hostel)$"](around:{r},{lat},{lon});
    """ % {"amenities": _COMMON_AMENITIES},
    "shop": """
      node["shop"](around:{r},{lat},{lon});
      way["shop"](around:{r},{lat},{lon});
    """,
    "restaurant": """
      node["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bakery)$"](around:{r},{lat},{lon});
      way["amenity"~"^(restaurant|cafe|fast_food|bar|pub|bakery)$"](around:{r},{lat},{lon});
    """,
    "health": """
      node["amenity"~"^(hospital|clinic|pharmacy|dentist|doctors|veterinary)$"](around:{r},{lat},{lon});
      way["amenity"~"^(hospital|clinic|pharmacy|dentist|doctors|veterinary)$"](around:{r},{lat},{lon});
    """,
    "office": """
      node["office"](around:{r},{lat},{lon});
      way["office"](around:{r},{lat},{lon});
    """,
    "hotel": """
      node["tourism"~"^(hotel|guest_house|hostel)$"](around:{r},{lat},{lon});
      way["tourism"~"^(hotel|guest_house|hostel)$"](around:{r},{lat},{lon});
    """,
    "education": """
      node["amenity"~"^(school|college|university)$"](around:{r},{lat},{lon});
      way["amenity"~"^(school|college|university)$"](around:{r},{lat},{lon});
    """,
}


def _address(tags: dict) -> str:
    parts = [
        tags.get("addr:housenumber"),
        tags.get("addr:street"),
        tags.get("addr:city") or tags.get("addr:suburb"),
    ]
    return ", ".join(p for p in parts if p)


def _category(tags: dict) -> str:
    for key in ("shop", "amenity", "office", "tourism"):
        if tags.get(key):
            return tags[key].replace("_", " ")
    return "business"


async def search_businesses(lat: float, lon: float, radius_m: float, type_key: str, limit: int = 400) -> list[dict]:
    """Query Overpass for every business in a radius, regardless of whether it has a website."""
    fragment = TYPE_FRAGMENTS.get(type_key, TYPE_FRAGMENTS["all"]).format(
        r=int(radius_m), lat=lat, lon=lon
    )
    query = f"[out:json][timeout:90];({fragment});out center tags {int(limit)};"

    async with httpx.AsyncClient(timeout=120) as client:
        resp = await client.post(
            OVERPASS_URL,
            data={"data": query},
            headers={"User-Agent": USER_AGENT},
        )
    resp.raise_for_status()
    elements = resp.json().get("elements", [])

    results = []
    seen_ids = set()
    for el in elements:
        # Dedupe by the OSM element itself, not by website: the "all" query has
        # overlapping sub-clauses (e.g. shop + amenity) that can match one element twice,
        # and most elements won't have a website at all so that can't be the dedupe key.
        key = (el.get("type"), el.get("id"))
        if key in seen_ids:
            continue
        seen_ids.add(key)

        tags = el.get("tags", {})
        website = tags.get("website") or tags.get("contact:website") or tags.get("url")
        website = website.strip() if website else None
        osm_email = tags.get("email") or tags.get("contact:email")
        osm_email = osm_email.strip().lower() if osm_email else None

        if el.get("type") == "node":
            elat, elon = el.get("lat"), el.get("lon")
        else:
            center = el.get("center") or {}
            elat, elon = center.get("lat"), center.get("lon")
        if elat is None or elon is None:
            continue

        results.append(
            {
                "name": tags.get("name", "Unnamed business"),
                "category": _category(tags),
                "website": website,
                "address": _address(tags),
                "lat": elat,
                "lon": elon,
                "osm_email": osm_email,
            }
        )

    return results
