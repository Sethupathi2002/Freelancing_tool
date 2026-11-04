from fastapi import APIRouter, Depends
from pydantic import BaseModel
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models import JobLead, User
from app.services import job_feed, settings_store
from app.services.auth import get_current_user
from app.services.resume_store import resume_path

router = APIRouter(prefix="/api/jobs", tags=["jobs"])


class JobLeadOut(BaseModel):
    model_config = {"from_attributes": True}

    id: str
    source: str
    title: str
    company: str
    url: str
    posted_at: str | None = None
    matched_keyword: str
    email: str | None
    status: str
    error: str | None
    discovered_at: str


class JobFeedSettings(BaseModel):
    job_feed_enabled: bool
    job_application_subject: str
    job_application_body: str


@router.get("", response_model=list[JobLeadOut])
async def list_jobs(
    status: str | None = None,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    query = select(JobLead).where(JobLead.user_id == current_user.id).order_by(JobLead.discovered_at.desc())
    if status:
        query = query.where(JobLead.status == status)
    result = await session.exec(query)
    return [
        JobLeadOut(
            id=j.id,
            source=j.source,
            title=j.title,
            company=j.company,
            url=j.url,
            posted_at=j.posted_at.isoformat() if j.posted_at else None,
            matched_keyword=j.matched_keyword,
            email=j.email,
            status=j.status,
            error=j.error,
            discovered_at=j.discovered_at.isoformat(),
        )
        for j in result.all()
    ]


@router.get("/settings", response_model=JobFeedSettings)
async def get_job_settings(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    return JobFeedSettings(
        job_feed_enabled=s.job_feed_enabled,
        job_application_subject=s.job_application_subject,
        job_application_body=s.job_application_body,
    )


@router.post("/settings", response_model=JobFeedSettings)
async def save_job_settings(
    payload: JobFeedSettings,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    s = await settings_store.get_user_settings(session, current_user.id)
    s.job_feed_enabled = payload.job_feed_enabled
    s.job_application_subject = payload.job_application_subject
    s.job_application_body = payload.job_application_body
    session.add(s)
    await session.commit()
    return payload


@router.get("/resume-status")
async def resume_status(current_user: User = Depends(get_current_user)):
    return {"exists": resume_path(current_user.id).exists()}


@router.post("/check-now")
async def check_now(current_user: User = Depends(get_current_user)):
    result = await job_feed.check_now_for_user(current_user.id)
    return result
