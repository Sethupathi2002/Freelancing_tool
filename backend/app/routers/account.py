"""Per-user email account connection (SMTP + IMAP) and resume upload — the
setup a user needs to complete before campaigns, follow-ups, or the job feed
can actually send anything on their behalf.
"""
from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models import User
from app.services import settings_store
from app.services.auth import get_current_user
from app.services.crypto import encrypt
from app.services.resume_store import resume_path

router = APIRouter(prefix="/api/account", tags=["account"])

_RESUME_MAX_BYTES = 5 * 1024 * 1024


class EmailAccountOut(BaseModel):
    smtp_host: str
    smtp_port: int
    smtp_user: str | None
    smtp_from_name: str
    imap_host: str
    imap_port: int
    connected: bool


class EmailAccountIn(BaseModel):
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str
    smtp_password: str
    smtp_from_name: str = ""
    imap_host: str = "imap.gmail.com"
    imap_port: int = 993


def _out(s) -> EmailAccountOut:
    return EmailAccountOut(
        smtp_host=s.smtp_host,
        smtp_port=s.smtp_port,
        smtp_user=s.smtp_user,
        smtp_from_name=s.smtp_from_name,
        imap_host=s.imap_host,
        imap_port=s.imap_port,
        connected=bool(s.smtp_user and s.smtp_password_encrypted),
    )


@router.get("/email", response_model=EmailAccountOut)
async def get_email_account(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    return _out(s)


@router.post("/email", response_model=EmailAccountOut)
async def save_email_account(
    payload: EmailAccountIn,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    email = payload.smtp_user.strip()
    if not email or "@" not in email:
        raise HTTPException(400, "Enter a valid email address")
    if not payload.smtp_password.strip():
        raise HTTPException(400, "Password/app password is required")

    s = await settings_store.get_user_settings(session, current_user.id)
    s.smtp_host = payload.smtp_host
    s.smtp_port = payload.smtp_port
    s.smtp_user = email
    s.smtp_password_encrypted = encrypt(payload.smtp_password)
    s.smtp_from_name = payload.smtp_from_name
    s.imap_host = payload.imap_host
    s.imap_port = payload.imap_port
    session.add(s)
    await session.commit()
    await session.refresh(s)
    return _out(s)


@router.delete("/email", response_model=EmailAccountOut)
async def disconnect_email_account(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    s.smtp_user = None
    s.smtp_password_encrypted = None
    session.add(s)
    await session.commit()
    await session.refresh(s)
    return _out(s)


class ProfileOut(BaseModel):
    roles: list[str]
    skills: list[str]
    experience_years: int | None
    bio: str
    sender_name: str
    portfolio_link: str
    work_types: list[str]
    stack: str


class ProfileIn(BaseModel):
    roles: list[str] = []
    skills: list[str] = []
    experience_years: int | None = None
    bio: str = ""
    sender_name: str = ""
    portfolio_link: str = ""
    work_types: list[str] = []
    stack: str = ""


def _profile_out(s) -> ProfileOut:
    return ProfileOut(
        roles=s.roles,
        skills=s.skills,
        experience_years=s.experience_years,
        bio=s.bio,
        sender_name=s.sender_name,
        portfolio_link=s.portfolio_link,
        work_types=s.work_types,
        stack=s.stack,
    )


@router.get("/profile", response_model=ProfileOut)
async def get_profile(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    return _profile_out(s)


@router.post("/profile", response_model=ProfileOut)
async def save_profile(
    payload: ProfileIn,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    s = await settings_store.get_user_settings(session, current_user.id)
    s.roles = payload.roles
    s.skills = payload.skills
    s.experience_years = payload.experience_years
    s.bio = payload.bio
    s.sender_name = payload.sender_name
    s.portfolio_link = payload.portfolio_link
    s.work_types = payload.work_types
    s.stack = payload.stack
    session.add(s)
    await session.commit()
    await session.refresh(s)
    return _profile_out(s)


@router.get("/resume")
async def get_resume_status(current_user: User = Depends(get_current_user)):
    return {"exists": resume_path(current_user.id).exists()}


@router.post("/resume")
async def upload_resume(file: UploadFile = File(...), current_user: User = Depends(get_current_user)):
    is_pdf = (file.content_type == "application/pdf") or (file.filename or "").lower().endswith(".pdf")
    if not is_pdf:
        raise HTTPException(400, "Resume must be a PDF file")
    data = await file.read()
    if len(data) > _RESUME_MAX_BYTES:
        raise HTTPException(400, "Resume must be under 5MB")
    path = resume_path(current_user.id)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return {"exists": True}


@router.delete("/resume")
async def delete_resume(current_user: User = Depends(get_current_user)):
    path = resume_path(current_user.id)
    if path.exists():
        path.unlink()
    return {"exists": False}
