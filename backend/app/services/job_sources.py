"""Fetchers for the four job/gig sources verified free (no signup/approval
gate) during planning: RemoteOK, Remotive, We Work Remotely, and Hacker
News's monthly "Freelancer? Seeking freelancer?" thread.

Each returns a list of plain dicts with the same normalized shape:
{source, external_id, title, company, description, url, posted_at}.
Callers (job_feed.py) are expected to wrap each call with its own timeout —
these functions don't impose one themselves, to keep them simple/testable.
"""
import re
from datetime import datetime, timezone

import httpx

USER_AGENT = "FreelanceLeadGeneratorPro/1.0 (local desktop tool)"

_SEEKING_FREELANCER_RE = re.compile(r"^\s*seeking[\s_-]*freelancer", re.IGNORECASE)


def _to_naive_utc(dt: datetime | None) -> datetime | None:
    """Postgres columns here are naive TIMESTAMP (see models.py:_now) — convert
    any timezone-aware value to UTC first (in case a source uses a non-UTC
    offset), then drop the tzinfo, so it round-trips to the same wall-clock
    value asyncpg will accept."""
    if dt is None:
        return None
    if dt.tzinfo is not None:
        dt = dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return _to_naive_utc(datetime.fromisoformat(value.replace("Z", "+00:00")))
    except ValueError:
        return None


async def fetch_remoteok() -> list[dict]:
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, timeout=20) as client:
        resp = await client.get("https://remoteok.com/api")
        resp.raise_for_status()
        data = resp.json()

    results = []
    for entry in data:
        # Element 0 is RemoteOK's own legal notice, not a job.
        if "id" not in entry or "position" not in entry:
            continue
        results.append(
            {
                "source": "remoteok",
                "external_id": str(entry["id"]),
                "title": entry.get("position", ""),
                "company": entry.get("company", ""),
                "description": entry.get("description") or "",
                "url": entry.get("url") or entry.get("apply_url") or "",
                "posted_at": _parse_iso(entry.get("date")),
            }
        )
    return results


async def fetch_remotive() -> list[dict]:
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, timeout=20) as client:
        resp = await client.get("https://remotive.com/api/remote-jobs")
        resp.raise_for_status()
        data = resp.json()

    results = []
    for entry in data.get("jobs", []):
        results.append(
            {
                "source": "remotive",
                "external_id": str(entry.get("id")),
                "title": entry.get("title", ""),
                "company": entry.get("company_name", ""),
                "description": entry.get("description") or "",
                "url": entry.get("url") or "",
                "posted_at": _parse_iso(entry.get("publication_date")),
            }
        )
    return results


async def fetch_weworkremotely() -> list[dict]:
    import xml.etree.ElementTree as ET
    from email.utils import parsedate_to_datetime

    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, timeout=20) as client:
        resp = await client.get("https://weworkremotely.com/categories/remote-programming-jobs.rss")
        resp.raise_for_status()
        xml_text = resp.text

    root = ET.fromstring(xml_text)
    results = []
    for item in root.findall(".//item"):
        guid = item.findtext("guid") or item.findtext("link") or ""
        if not guid:
            continue
        pub_date_raw = item.findtext("pubDate")
        try:
            posted_at = _to_naive_utc(parsedate_to_datetime(pub_date_raw)) if pub_date_raw else None
        except (TypeError, ValueError):
            posted_at = None

        title = item.findtext("title") or ""
        company = title.split(":", 1)[0].strip() if ":" in title else ""
        results.append(
            {
                "source": "weworkremotely",
                "external_id": guid,
                "title": title,
                "company": company,
                "description": item.findtext("description") or "",
                "url": item.findtext("link") or guid,
                "posted_at": posted_at,
            }
        )
    return results


async def fetch_hn_freelance_thread() -> list[dict]:
    """Resolves the current month's "Ask HN: Freelancer? Seeking freelancer?"
    thread specifically (NOT a generic keyword search — verified live during
    planning that generic search returns unrelated Ask HN posts), then
    returns only the "SEEKING FREELANCER" comments (skipping the far more
    common "SEEKING WORK" self-promotion posts in the same thread)."""
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, timeout=20) as client:
        story_resp = await client.get(
            "https://hn.algolia.com/api/v1/search_by_date",
            params={"query": "Freelancer Seeking freelancer", "tags": "story", "hitsPerPage": 5},
        )
        story_resp.raise_for_status()
        stories = story_resp.json().get("hits", [])
        thread = next(
            (s for s in stories if "freelancer" in s.get("title", "").lower() and "seeking" in s.get("title", "").lower()),
            None,
        )
        if thread is None:
            return []

        story_id = thread["objectID"]
        comments_resp = await client.get(
            "https://hn.algolia.com/api/v1/search",
            params={"tags": f"comment,story_{story_id}", "hitsPerPage": 200},
        )
        comments_resp.raise_for_status()
        comments = comments_resp.json().get("hits", [])

    results = []
    for c in comments:
        text = c.get("comment_text") or ""
        if not _SEEKING_FREELANCER_RE.match(text.strip()):
            continue
        # First line (up to the first <p>) is normally a short role/location summary — use it as the title.
        title_line = re.split(r"<p>", text, maxsplit=1)[0]
        title_line = re.sub(r"<[^>]+>", " ", title_line).strip()[:200] or "Seeking freelancer (HN)"
        results.append(
            {
                "source": "hn_freelance",
                "external_id": str(c["objectID"]),
                "title": title_line,
                "company": c.get("author", ""),
                "description": text,
                "url": f"https://news.ycombinator.com/item?id={c['objectID']}",
                "posted_at": _parse_iso(c.get("created_at")),
            }
        )
    return results
