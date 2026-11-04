"""Periodically sends one follow-up to contacts who haven't replied after
FOLLOWUP_DELAY_DAYS, up to FOLLOWUP_MAX_COUNT times. Opt-in per user — only
does work for users whose `UserSettings.followups_enabled` is set and who
have connected their own SMTP account (Account settings). Same periodic-loop
shape as reply_watcher.py, much coarser interval since this only needs
day-granularity.
"""
import asyncio
import logging
from datetime import timedelta

from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.config import settings
from app.database import async_session_maker
from app.models import Contact, SentEmail, UserSettings
from app.models import _now  # naive-UTC helper — see models.py for why it's naive
from app.services import settings_store
from app.services.crypto import decrypt
from app.services.email_sender import send_bulk_emails
from app.services.resume_store import resume_path

logger = logging.getLogger(__name__)


async def _check_once_for_user(session: AsyncSession, user_settings: UserSettings) -> int:
    if not user_settings.smtp_user or not user_settings.smtp_password_encrypted:
        return 0

    user_id = user_settings.id
    cutoff = _now() - timedelta(days=settings.followup_delay_days)

    result = await session.exec(
        select(Contact).where(
            Contact.user_id == user_id,
            Contact.status == "contacted",
            Contact.last_contacted_at <= cutoff,
            Contact.follow_up_count < settings.followup_max_count,
        )
    )
    due = list(result.all())

    sent_count = 0
    resume = resume_path(user_id)
    for contact in due:
        recipient = {
            "id": contact.id,
            "name": contact.name,
            "category": contact.category,
            "website": contact.website or "",
            "email": contact.email,
        }
        try:
            results = await send_bulk_emails(
                smtp_host=user_settings.smtp_host,
                smtp_port=user_settings.smtp_port,
                smtp_user=user_settings.smtp_user,
                smtp_password=decrypt(user_settings.smtp_password_encrypted),
                smtp_from_name=user_settings.smtp_from_name or "Freelancer",
                recipients=[recipient],
                subject_template=user_settings.followup_subject,
                body_template=user_settings.followup_body,
                portfolio_link=user_settings.portfolio_link,
                sender_name=user_settings.sender_name,
                stack=user_settings.stack,
                attachment_path=str(resume) if resume.exists() else None,
            )
        except Exception:
            logger.warning("Follow-up send failed for %s", contact.email, exc_info=True)
            continue

        r = results[0]
        session.add(
            SentEmail(
                user_id=user_id,
                recipient_email=contact.email,
                recipient_name=contact.name,
                subject=user_settings.followup_subject,
                body=user_settings.followup_body,
                status=r["status"],
                error=r["error"],
            )
        )
        if r["status"] == "sent":
            contact.follow_up_count += 1
            contact.last_contacted_at = _now()
            session.add(contact)
            sent_count += 1
        await session.commit()

    return sent_count


async def check_once() -> int:
    """Runs one sweep across every user who has follow-ups enabled."""
    total = 0
    async with async_session_maker() as session:
        enabled = await settings_store.list_followup_enabled(session)
        for user_settings in enabled:
            total += await _check_once_for_user(session, user_settings)
    return total


async def run_forever() -> None:
    while True:
        try:
            await check_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Follow-up scheduler cycle failed unexpectedly.", exc_info=True)
        await asyncio.sleep(settings.followup_check_interval_s)
