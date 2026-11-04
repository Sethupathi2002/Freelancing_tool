"""Free geocoding via OpenStreetMap's Nominatim service."""
import httpx

NOMINATIM_URL = "https://nominatim.openstreetmap.org/search"
# Nominatim's usage policy requires a descriptive User-Agent identifying the app.
USER_AGENT = "FreelanceLeadGeneratorPro/1.0 (local desktop tool)"


async def geocode_location(query: str) -> dict | None:
    """Resolve a free-text place name to coordinates. Returns None if not found."""
    async with httpx.AsyncClient(timeout=10) as client:
        resp = await client.get(
            NOMINATIM_URL,
            params={"q": query, "format": "json", "limit": 1},
            headers={"User-Agent": USER_AGENT},
        )
    resp.raise_for_status()
    results = resp.json()
    if not results:
        return None
    r = results[0]
    bbox = r.get("boundingbox")  # Nominatim: [south_lat, north_lat, west_lon, east_lon]
    return {
        "lat": float(r["lat"]),
        "lon": float(r["lon"]),
        "display_name": r["display_name"],
        "bbox": (
            {
                "ymin": float(bbox[0]),
                "ymax": float(bbox[1]),
                "xmin": float(bbox[2]),
                "xmax": float(bbox[3]),
            }
            if bbox
            else None
        ),
    }
