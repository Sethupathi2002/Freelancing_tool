"""The autonomous campaign engine: walks a list of cities, tiles each one
into ~batch_size-business blocks (quadtree, adaptive to local density),
sends each block through the same search -> scrape -> send pipeline used by
manual search, and paces itself against a daily send cap.

Designed to run without the backend staying up 24/7: progress (current city,
current tile queue, today's send count) is persisted after every block, and
`resume_all_on_startup()` (called from the app lifespan) picks any
`running`/`paused_daily_cap` campaign back up wherever it left off.
"""
import asyncio
import logging
from datetime import datetime, timezone

from overturemaps.models import BBox
from sqlmodel import select

from app.config import settings
from app.database import async_session_maker
from app.models import DEFAULT_TEMPLATE_BODY, DEFAULT_TEMPLATE_SUBJECT, Campaign, CampaignCity, Lead, SentEmail
from app.services import campaign_events, contacts, email_scraper, email_sender, overture, settings_store
from app.services.crypto import decrypt
from app.services.overture import _bbox_from_radius  # noqa: F401 (re-exported for tests)
from app.services.resume_store import resume_path

logger = logging.getLogger(__name__)

# Below this tile width (~55m), stop splitting and just take whatever's there —
# guards against pathological recursion in a spot with 100+ businesses in one building.
MIN_TILE_DEGREES = 0.0005

# Rough degrees->km at the equator, consistent with overture.py's own conversion —
# only used for a human-readable "~Nkm wide" progress label, not for search math.
_KM_PER_DEGREE = 111.32


def _tile_progress_fields(tile: BBox, queue_remaining: int) -> dict:
    return {
        "tile": {
            "lat": (tile.ymin + tile.ymax) / 2,
            "lon": (tile.xmin + tile.xmax) / 2,
            "width_km": (tile.xmax - tile.xmin) * _KM_PER_DEGREE,
        },
        "queue_remaining": queue_remaining,
    }

DEFAULT_TEMPLATE = {"subject": DEFAULT_TEMPLATE_SUBJECT, "body": DEFAULT_TEMPLATE_BODY}


def _today():
    return datetime.now(timezone.utc).date()


def _split_quadrants(b: BBox) -> list[BBox]:
    mid_x = (b.xmin + b.xmax) / 2
    mid_y = (b.ymin + b.ymax) / 2
    return [
        BBox(b.xmin, b.ymin, mid_x, mid_y),
        BBox(mid_x, b.ymin, b.xmax, mid_y),
        BBox(b.xmin, mid_y, mid_x, b.ymax),
        BBox(mid_x, mid_y, b.xmax, b.ymax),
    ]


def _publish_stats(campaign: Campaign) -> None:
    queue = (campaign.current_block or {}).get("queue") or []
    campaign_events.publish(
        campaign.id,
        {
            "type": "stats",
            "status": campaign.status,
            "sent_today": campaign.sent_today,
            "daily_cap": campaign.daily_cap,
            "total_found": campaign.total_found,
            "total_sent": campaign.total_sent,
            "total_failed": campaign.total_failed,
            "total_no_email": campaign.total_no_email,
            "total_already_contacted": campaign.total_already_contacted,
            "queue_remaining": len(queue),
        },
    )


async def _get_cities(session, campaign_id: str) -> list[CampaignCity]:
    result = await session.exec(
        select(CampaignCity).where(CampaignCity.campaign_id == campaign_id).order_by(CampaignCity.order_index)
    )
    return list(result.all())


async def _run_campaign(campaign_id: str) -> None:
    while True:
        async with async_session_maker() as session:
            campaign = await session.get(Campaign, campaign_id)
            if campaign is None or campaign.status not in ("running", "paused_daily_cap"):
                return

            user_settings = await settings_store.get_user_settings(session, campaign.user_id)
            if not user_settings.smtp_user or not user_settings.smtp_password_encrypted:
                campaign.status = "paused_manual"
                campaign_events.log(
                    session,
                    campaign.id,
                    "Paused — no email account connected. Add your SMTP details in Account "
                    "settings, then resume.",
                    level="warning",
                )
                session.add(campaign)
                await session.commit()
                _publish_stats(campaign)
                return

            today = _today()
            if campaign.sent_today_date != today:
                campaign.sent_today = 0
                campaign.sent_today_date = today

            if campaign.sent_today >= campaign.daily_cap:
                if campaign.status != "paused_daily_cap":
                    campaign.status = "paused_daily_cap"
                    campaign_events.log(
                        session,
                        campaign.id,
                        f"Daily cap reached ({campaign.sent_today}/{campaign.daily_cap}) — "
                        "resumes automatically once the backend is next running on a new day.",
                    )
                session.add(campaign)
                await session.commit()
                _publish_stats(campaign)
                return

            # Below this point we know we're allowed to do real work today.
            campaign.status = "running"

            cities = await _get_cities(session, campaign.id)
            if campaign.current_city_index >= len(cities):
                campaign.status = "completed"
                campaign_events.log(session, campaign.id, "Campaign completed — every city processed.")
                session.add(campaign)
                await session.commit()
                _publish_stats(campaign)
                return

            city = cities[campaign.current_city_index]

            if not campaign.current_block or not campaign.current_block.get("queue"):
                seed = _bbox_from_radius(city.lat, city.lon, campaign.city_radius_km * 1000)
                campaign.current_block = {"queue": [seed.as_dict()]}
                city.status = "in_progress"
                campaign_events.log(session, campaign.id, f"Starting {city.name}.")
                session.add(city)
                session.add(campaign)
                await session.commit()
                continue

            queue = list(campaign.current_block["queue"])
            tile_dict = queue.pop(0)
            tile = BBox.from_dict(tile_dict)
            tile_width = tile.xmax - tile.xmin

            campaign_events.publish(
                campaign.id,
                {
                    "type": "progress",
                    "phase": "searching",
                    "city": city.name,
                    **_tile_progress_fields(tile, len(queue)),
                },
            )
            businesses, search_timed_out = await overture.search_places_in_bbox(
                tile, campaign.business_type, campaign.batch_size
            )
            if search_timed_out:
                campaign_events.log(
                    session,
                    campaign.id,
                    f"{city.name}: search timed out for an area near "
                    f"{(tile.ymin + tile.ymax) / 2:.2f}°N, {(tile.xmin + tile.xmax) / 2:.2f}°E — "
                    "treating as no results here. This is a network issue, not an empty area; "
                    "re-running the campaign later may pick up businesses this tile missed.",
                    level="warning",
                )
            campaign_events.publish(
                campaign.id,
                {
                    "type": "progress",
                    "phase": "found_in_tile",
                    "city": city.name,
                    "count": len(businesses),
                    **_tile_progress_fields(tile, len(queue)),
                },
            )

            if len(businesses) >= campaign.batch_size and tile_width > MIN_TILE_DEGREES:
                for q in _split_quadrants(tile):
                    queue.append(q.as_dict())
                campaign.current_block = {"queue": queue}
                campaign_events.publish(
                    campaign.id,
                    {
                        "type": "progress",
                        "phase": "splitting",
                        "city": city.name,
                        "count": 4,
                        **_tile_progress_fields(tile, len(queue)),
                    },
                )
                session.add(campaign)
                await session.commit()
                continue

            campaign.current_block = {"queue": queue}
            city.businesses_found += len(businesses)
            campaign.total_found += len(businesses)

            campaign_events.publish(
                campaign.id,
                {
                    "type": "progress",
                    "phase": "scraping",
                    "city": city.name,
                    "count": len(businesses),
                    **_tile_progress_fields(tile, len(queue)),
                },
            )
            scrape_targets = [None if b["source_email"] else b["website"] for b in businesses]
            scrape_results = await email_scraper.find_emails_bulk(
                scrape_targets, concurrency=settings.scrape_concurrency
            )
            emails = []
            for biz, result in zip(businesses, scrape_results):
                emails.append(biz.pop("source_email") or result.email)
                biz["site_issues"] = ",".join(result.site_issues) if result.site_issues else None

            sent_count = 0
            failed_count = 0
            skipped_count = 0
            no_email_count = 0
            already_contacted_count = 0
            hit_cap_mid_block = False
            for biz, email in zip(businesses, emails):
                # Created for every considered business, regardless of outcome — this is
                # what lets the campaign map show a marker (and the right status) for a
                # business even when nothing was ever sent to it, and survives page reload
                # since it's persisted (not just broadcast live over the WS).
                lead = Lead(user_id=campaign.user_id, search_id=campaign.id, campaign_id=campaign.id, email=email, **biz)
                session.add(lead)

                if not email:
                    lead.status = "no_email"
                    no_email_count += 1
                    campaign.total_no_email += 1
                    campaign_events.publish(
                        campaign.id,
                        {
                            "type": "email",
                            "city": city.name,
                            "name": biz["name"],
                            "email": None,
                            "status": "no_email",
                            "error": None,
                            "lat": biz["lat"],
                            "lon": biz["lon"],
                        },
                    )
                    _publish_stats(campaign)
                    continue
                if campaign.sent_today >= campaign.daily_cap:
                    hit_cap_mid_block = True
                    break

                # A Contact row means this address has been reached before — by this
                # campaign on an earlier run over the same area, a different campaign, or
                # manual search. Re-running a search over a city that's already been
                # processed must not re-email everyone in it; only genuinely new addresses
                # (or ones that were found but never actually sent to) should go out.
                existing_contact = await contacts.get_contact(session, campaign.user_id, email)
                if existing_contact is not None:
                    if existing_contact.status == "unsubscribed":
                        lead.status = "skipped"
                        skipped_count += 1
                    else:
                        lead.status = "already_contacted"
                        already_contacted_count += 1
                        campaign.total_already_contacted += 1
                        campaign_events.publish(
                            campaign.id,
                            {
                                "type": "email",
                                "city": city.name,
                                "name": biz["name"],
                                "email": email,
                                "status": "already_contacted",
                                "error": None,
                                "lat": biz["lat"],
                                "lon": biz["lon"],
                            },
                        )
                        _publish_stats(campaign)
                    continue

                bucket = overture.categorize(biz["category"])
                template = campaign.templates.get(bucket) or campaign.templates.get("other") or DEFAULT_TEMPLATE

                recipient = {
                    "id": lead.id,
                    "name": biz["name"],
                    "category": biz["category"],
                    "website": biz["website"] or "",
                    "site_issues": biz["site_issues"],
                    "email": email,
                }
                resume = resume_path(campaign.user_id)
                results = await email_sender.send_bulk_emails(
                    smtp_host=user_settings.smtp_host,
                    smtp_port=user_settings.smtp_port,
                    smtp_user=user_settings.smtp_user,
                    smtp_password=decrypt(user_settings.smtp_password_encrypted),
                    smtp_from_name=user_settings.smtp_from_name or "Freelancer",
                    recipients=[recipient],
                    subject_template=template["subject"],
                    body_template=template["body"],
                    portfolio_link=campaign.portfolio_link,
                    sender_name=campaign.sender_name,
                    stack=user_settings.stack,
                    attachment_path=str(resume) if resume.exists() else None,
                )
                r = results[0]
                session.add(
                    SentEmail(
                        user_id=campaign.user_id,
                        lead_id=lead.id,
                        campaign_id=campaign.id,
                        recipient_email=email,
                        recipient_name=biz["name"],
                        subject=template["subject"],
                        body=template["body"],
                        status=r["status"],
                        error=r["error"],
                    )
                )
                campaign_events.publish(
                    campaign.id,
                    {
                        "type": "email",
                        "city": city.name,
                        "name": biz["name"],
                        "email": email,
                        "status": r["status"],
                        "error": r["error"],
                        "lat": biz["lat"],
                        "lon": biz["lon"],
                    },
                )
                if r["status"] == "sent":
                    lead.status = "sent"
                    campaign.sent_today += 1
                    campaign.total_sent += 1
                    city.emails_sent += 1
                    sent_count += 1
                    await contacts.upsert_on_send(
                        session,
                        campaign.user_id,
                        email,
                        biz["name"],
                        biz.get("website"),
                        biz["category"],
                        campaign.id,
                        lat=biz["lat"],
                        lon=biz["lon"],
                    )
                else:
                    lead.status = "failed"
                    campaign.total_failed += 1
                    city.emails_failed += 1
                    failed_count += 1
                _publish_stats(campaign)

            skip_note = f", skipped {skipped_count} unsubscribed" if skipped_count else ""
            no_email_note = f", no email {no_email_count}" if no_email_count else ""
            already_contacted_note = (
                f", already contacted {already_contacted_count}" if already_contacted_count else ""
            )
            campaign_events.log(
                session,
                campaign.id,
                f"{city.name}: block done — found {len(businesses)}, sent {sent_count}, "
                f"failed {failed_count}{no_email_note}{already_contacted_note}{skip_note}.",
            )

            if not queue and not hit_cap_mid_block:
                city.status = "done"
                campaign.current_city_index += 1
                campaign.current_block = None
                campaign_events.log(session, campaign.id, f"Finished {city.name}.")

            session.add(campaign)
            session.add(city)
            await session.commit()
            _publish_stats(campaign)


class CampaignRunner:
    """Tracks the one asyncio task per campaign actually executing in this process."""

    def __init__(self) -> None:
        self._tasks: dict[str, asyncio.Task] = {}

    def is_active(self, campaign_id: str) -> bool:
        task = self._tasks.get(campaign_id)
        return task is not None and not task.done()

    def start(self, campaign_id: str) -> None:
        if self.is_active(campaign_id):
            return
        task = asyncio.create_task(_run_campaign(campaign_id))
        self._tasks[campaign_id] = task

    async def stop_all(self) -> None:
        """Called on app shutdown — safe to cancel abruptly, progress is persisted per-block."""
        for task in self._tasks.values():
            if not task.done():
                task.cancel()
        for task in self._tasks.values():
            try:
                await task
            except (asyncio.CancelledError, Exception):
                pass
        self._tasks.clear()


runner = CampaignRunner()


async def resume_all_on_startup() -> None:
    async with async_session_maker() as session:
        result = await session.exec(
            select(Campaign).where(Campaign.status.in_(["running", "paused_daily_cap"]))
        )
        campaigns = list(result.all())
    for campaign in campaigns:
        runner.start(campaign.id)
