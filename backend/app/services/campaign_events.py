"""In-process pub/sub for live campaign progress. WebSocket subscribers for a
campaign_id get pushed events as campaign_runner produces them. Single-process
only (matches this app's existing single-worker asyncio background-task
design) — would need Redis pub/sub if this ever ran with multiple backend
workers.

High-frequency event types (progress/email/stats) are live-only, never
persisted — a long campaign with thousands of sends would otherwise bloat
CampaignLog. `log()` is the one path that both persists (for history/reload)
and publishes (for the live feed), and is what milestone events go through.
"""
import asyncio
from collections import defaultdict

from app.models import CampaignLog

_subscribers: dict[str, set[asyncio.Queue]] = defaultdict(set)


def subscribe(campaign_id: str) -> asyncio.Queue:
    q: asyncio.Queue = asyncio.Queue(maxsize=200)
    _subscribers[campaign_id].add(q)
    return q


def unsubscribe(campaign_id: str, q: asyncio.Queue) -> None:
    _subscribers[campaign_id].discard(q)
    if not _subscribers[campaign_id]:
        _subscribers.pop(campaign_id, None)


def publish(campaign_id: str, event: dict) -> None:
    for q in list(_subscribers.get(campaign_id, ())):
        try:
            q.put_nowait(event)
        except asyncio.QueueFull:
            pass  # a slow/stuck consumer shouldn't be able to block the campaign runner


def log(session, campaign_id: str, message: str, level: str = "info") -> None:
    session.add(CampaignLog(campaign_id=campaign_id, level=level, message=message))
    publish(campaign_id, {"type": "log", "level": level, "message": message})
