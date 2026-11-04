"""Polls the four free job sources (job_sources.py) for new freelance-shaped
postings, matches against each opted-in user's profile (roles + skills, see
UserSettings/account.py), extracts a contact email where possible (reusing
the same extraction logic email_scraper.py already uses for business
websites), and — if that user's
per-day cap hasn't been hit — sends an application email with the resume
attached. Postings with no email are still recorded for manual apply via
their listing link.

Opt-in per user via `UserSettings.job_feed_enabled`, and only sends once that
user has connected their own SMTP account and uploaded a resume (Account
settings) — otherwise the listing is recorded with status "no_email" for
manual apply.

Listing text (title/description) is read only as data to match keywords
against and to scan for an email address — never passed to a model, never
treated as instructions. This matters concretely: a RemoteOK listing found
during development contained text aimed at an AI reader, apparently to
catch bots that act on scraped content.
"""
import asyncio
import logging
from datetime import datetime, timezone

from sqlmodel import func, select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.config import settings
from app.database import async_session_maker
from app.models import JobLead, SentEmail, UserSettings
from app.services import job_sources, settings_store
from app.services.crypto import decrypt
from app.services.email_scraper import _best_email  # noqa: F401 (re-exported for tests)
from app.services.email_sender import send_bulk_emails
from app.services.resume_store import resume_path

# Never send with these still in place — they're the literal placeholder
# defaults (models.py's DEFAULT_TEMPLATE_*) and mean the user hasn't actually
# set up their template yet. Sending anyway looks broken to a real recipient
# ("Best, Your Name", a dead example.com-style link).
_PLACEHOLDER_SENDER_NAME = "Your Name"
_PLACEHOLDER_PORTFOLIO_LINK = "https://your-portfolio.com"

logger = logging.getLogger(__name__)

_SOURCE_TIMEOUT_S = 30

_FETCHERS = {
    "remoteok": job_sources.fetch_remoteok,
    "remotive": job_sources.fetch_remotive,
    "weworkremotely": job_sources.fetch_weworkremotely,
    "hn_freelance": job_sources.fetch_hn_freelance_thread,
}


def _today_start() -> datetime:
    # Naive UTC, to compare against JobLead.discovered_at (see models.py:_now).
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    return now.replace(hour=0, minute=0, second=0, microsecond=0)


def _matches_keywords(lead: dict, keywords: list[str]) -> str | None:
    text = f"{lead.get('title', '')} {lead.get('description', '')} {lead.get('company', '')}".lower()
    for kw in keywords:
        if kw.strip() and kw.strip().lower() in text:
            return kw.strip()
    return None


async def _fetch_all() -> list[dict]:
    async def _bounded(name: str, fn) -> list[dict]:
        try:
            return await asyncio.wait_for(fn(), timeout=_SOURCE_TIMEOUT_S)
        except Exception:
            logger.warning("Job source %r failed — skipping this cycle.", name, exc_info=True)
            return []

    results = await asyncio.gather(*(_bounded(name, fn) for name, fn in _FETCHERS.items()))
    return [lead for batch in results for lead in batch]


async def _applied_count_today(session: AsyncSession, user_id: str) -> int:
    result = await session.exec(
        select(func.count()).select_from(JobLead).where(
            JobLead.user_id == user_id, JobLead.status == "applied", JobLead.discovered_at >= _today_start()
        )
    )
    return result.one()


async def _check_once_for_user(session: AsyncSession, user_settings: UserSettings, raw_leads: list[dict]) -> dict:
    user_id = user_settings.id
    keywords = [k for k in (*user_settings.roles, *user_settings.skills, *user_settings.work_types) if k.strip()]
    if not keywords:
        return {"new": 0, "applied": 0, "skipped_no_keywords": True}

    send_ready = (
        user_settings.sender_name not in (None, "", _PLACEHOLDER_SENDER_NAME)
        and user_settings.portfolio_link not in (None, "", _PLACEHOLDER_PORTFOLIO_LINK)
        and bool(user_settings.smtp_user and user_settings.smtp_password_encrypted)
    )

    new_count = 0
    applied_count = 0
    applied_today = await _applied_count_today(session, user_id)

    for raw in raw_leads:
        matched = _matches_keywords(raw, keywords)
        if not matched:
            continue

        existing = await session.exec(
            select(JobLead).where(
                JobLead.user_id == user_id,
                JobLead.source == raw["source"],
                JobLead.external_id == raw["external_id"],
            )
        )
        if existing.first() is not None:
            continue

        email = _best_email(raw.get("description") or "")
        lead = JobLead(
            user_id=user_id,
            source=raw["source"],
            external_id=raw["external_id"],
            title=raw["title"],
            company=raw.get("company", ""),
            description=(raw.get("description") or "")[:2000],
            url=raw.get("url", ""),
            posted_at=raw.get("posted_at"),
            matched_keyword=matched,
            email=email,
        )

        if email is None:
            lead.status = "no_email"
        elif not send_ready:
            lead.status = "no_email"
            lead.error = (
                "Your email account isn't connected yet, or your name/portfolio link are still "
                "placeholders — finish setup in Account settings before applications can send. "
                "Apply manually via the listing link."
            )
        elif applied_today >= settings.job_apply_daily_cap:
            lead.status = "no_email"
            lead.error = "Daily application cap reached — not sent; apply manually via the listing link."
        else:
            subject = user_settings.job_application_subject
            body = user_settings.job_application_body
            recipient = {
                "id": lead.id,
                "name": lead.company or raw["title"],
                "category": "",
                "website": "",
                "job_title": raw["title"],
                "company_name": lead.company or "there",
                "email": email,
            }
            try:
                results = await send_bulk_emails(
                    smtp_host=user_settings.smtp_host,
                    smtp_port=user_settings.smtp_port,
                    smtp_user=user_settings.smtp_user,
                    smtp_password=decrypt(user_settings.smtp_password_encrypted),
                    smtp_from_name=user_settings.smtp_from_name or "Freelancer",
                    recipients=[recipient],
                    subject_template=subject,
                    body_template=body,
                    portfolio_link=user_settings.portfolio_link,
                    sender_name=user_settings.sender_name,
                    stack=user_settings.stack,
                    attachment_path=str(resume_path(user_id)),
                )
                r = results[0]
                session.add(
                    SentEmail(
                        user_id=user_id,
                        recipient_email=email,
                        recipient_name=lead.company or raw["title"],
                        subject=subject,
                        body=body,
                        status=r["status"],
                        error=r["error"],
                    )
                )
                if r["status"] == "sent":
                    lead.status = "applied"
                    applied_today += 1
                    applied_count += 1
                else:
                    lead.status = "failed"
                    lead.error = r["error"]
            except Exception as exc:
                lead.status = "failed"
                lead.error = str(exc)

        session.add(lead)
        new_count += 1

    return {"new": new_count, "applied": applied_count}


async def check_once() -> dict:
    """Runs one poll cycle across every user who has the job feed enabled."""
    async with async_session_maker() as session:
        enabled = await settings_store.list_job_feed_enabled(session)
    if not enabled:
        return {"new": 0, "applied": 0, "skipped_disabled": True}

    raw_leads = await _fetch_all()

    total_new = 0
    total_applied = 0
    async with async_session_maker() as session:
        for user_settings in enabled:
            result = await _check_once_for_user(session, user_settings, raw_leads)
            total_new += result["new"]
            total_applied += result["applied"]
        await session.commit()

    return {"new": total_new, "applied": total_applied}


async def check_now_for_user(user_id: str) -> dict:
    """Manual "check now" trigger for a single user (Jobs page button)."""
    async with async_session_maker() as session:
        user_settings = await settings_store.get_user_settings(session, user_id)
        if not user_settings.job_feed_enabled:
            return {"new": 0, "applied": 0, "skipped_disabled": True}
        raw_leads = await _fetch_all()
        result = await _check_once_for_user(session, user_settings, raw_leads)
        await session.commit()
        return result


async def run_forever() -> None:
    while True:
        try:
            await check_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Job feed cycle failed unexpectedly.", exc_info=True)
        await asyncio.sleep(settings.job_feed_check_interval_s)
