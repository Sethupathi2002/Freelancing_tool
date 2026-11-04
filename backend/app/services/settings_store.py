"""Per-user settings, persisted in the `UserSettings` table (one row per
user, created lazily on first access). Replaces the old global
settings.json/profile.json files now that everything is scoped per account.
"""
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.models import UserSettings


async def get_user_settings(session: AsyncSession, user_id: str) -> UserSettings:
    row = await session.get(UserSettings, user_id)
    if row is None:
        row = UserSettings(id=user_id)
        session.add(row)
        await session.commit()
        await session.refresh(row)
    return row


async def list_followup_enabled(session: AsyncSession) -> list[UserSettings]:
    result = await session.exec(select(UserSettings).where(UserSettings.followups_enabled.is_(True)))
    return list(result.all())


async def list_job_feed_enabled(session: AsyncSession) -> list[UserSettings]:
    result = await session.exec(select(UserSettings).where(UserSettings.job_feed_enabled.is_(True)))
    return list(result.all())
