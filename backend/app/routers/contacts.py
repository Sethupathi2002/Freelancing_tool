from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models import CONTACT_STATUSES, Contact, User
from app.services import reply_watcher, settings_store
from app.services.auth import get_current_user

router = APIRouter(prefix="/api/contacts", tags=["contacts"])


class ContactOut(BaseModel):
    model_config = {"from_attributes": True}

    id: str
    email: str
    name: str
    website: str | None
    category: str
    status: str
    notes: str
    lat: float | None
    lon: float | None
    first_contacted_at: datetime
    last_contacted_at: datetime
    last_reply_at: datetime | None
    follow_up_count: int
    campaign_id: str | None


class ContactUpdate(BaseModel):
    status: str | None = None
    notes: str | None = None


class FollowupSettings(BaseModel):
    followups_enabled: bool
    followup_subject: str
    followup_body: str


@router.get("", response_model=list[ContactOut])
async def list_contacts(
    status: str | None = None,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    query = select(Contact).where(Contact.user_id == current_user.id).order_by(Contact.last_contacted_at.desc())
    if status:
        query = query.where(Contact.status == status)
    result = await session.exec(query)
    return list(result.all())


@router.patch("/{contact_id}", response_model=ContactOut)
async def update_contact(
    contact_id: str,
    payload: ContactUpdate,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    contact = await session.get(Contact, contact_id)
    if contact is None or contact.user_id != current_user.id:
        raise HTTPException(404, "Contact not found")
    if payload.status is not None:
        if payload.status not in CONTACT_STATUSES:
            raise HTTPException(400, f"status must be one of: {', '.join(CONTACT_STATUSES)}")
        contact.status = payload.status
    if payload.notes is not None:
        contact.notes = payload.notes
    session.add(contact)
    await session.commit()
    await session.refresh(contact)
    return contact


@router.post("/check-replies")
async def check_replies_now(current_user: User = Depends(get_current_user)):
    replied = await reply_watcher.check_once_for_user(current_user.id)
    return {"newly_replied": replied}


@router.get("/followup-settings", response_model=FollowupSettings)
async def get_followup_settings(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    return FollowupSettings(
        followups_enabled=s.followups_enabled, followup_subject=s.followup_subject, followup_body=s.followup_body
    )


@router.post("/followup-settings", response_model=FollowupSettings)
async def save_followup_settings(
    payload: FollowupSettings,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    s = await settings_store.get_user_settings(session, current_user.id)
    s.followups_enabled = payload.followups_enabled
    s.followup_subject = payload.followup_subject
    s.followup_body = payload.followup_body
    session.add(s)
    await session.commit()
    return payload
