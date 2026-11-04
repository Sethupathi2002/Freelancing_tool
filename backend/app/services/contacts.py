"""Shared Contact (CRM) helpers used by every send path and the mail watchers.

A Contact is one row per unique (user, email address), independent of any
single search or campaign — the anchor reply detection, follow-ups, and the
pipeline page all read and write.
"""
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.models import Contact
from app.models import _now  # naive-UTC helper — see models.py for why it's naive


async def get_contact(session: AsyncSession, user_id: str, email: str) -> Contact | None:
    result = await session.exec(select(Contact).where(Contact.user_id == user_id, Contact.email == email))
    return result.first()


async def upsert_on_send(
    session: AsyncSession,
    user_id: str,
    email: str,
    name: str,
    website: str | None,
    category: str,
    campaign_id: str | None,
    lat: float | None = None,
    lon: float | None = None,
) -> Contact:
    contact = await get_contact(session, user_id, email)
    now = _now()
    if contact is None:
        contact = Contact(
            user_id=user_id,
            email=email,
            name=name,
            website=website,
            category=category,
            campaign_id=campaign_id,
            lat=lat,
            lon=lon,
            first_contacted_at=now,
            last_contacted_at=now,
        )
    else:
        contact.last_contacted_at = now
        contact.name = name or contact.name
        contact.website = website or contact.website
        contact.category = category or contact.category
        if campaign_id:
            contact.campaign_id = campaign_id
        if lat is not None and lon is not None:
            contact.lat = lat
            contact.lon = lon
    session.add(contact)
    return contact


async def mark_replied(session: AsyncSession, user_id: str, email: str) -> bool:
    """Records the reply. Only flips status to "replied" if the contact was still
    at the untouched default — a reply after the user has already manually moved
    a contact further along (interested, meeting_booked, ...) shouldn't regress it."""
    contact = await get_contact(session, user_id, email)
    if contact is None:
        return False
    contact.last_reply_at = _now()
    if contact.status == "contacted":
        contact.status = "replied"
    session.add(contact)
    return True
