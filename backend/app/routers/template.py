from fastapi import APIRouter, Depends
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models import User
from app.schemas import ProfileDefaults, TemplateSettings
from app.services import settings_store
from app.services.auth import get_current_user

router = APIRouter(prefix="/api/template", tags=["template"])
profile_router = APIRouter(prefix="/api/profile", tags=["profile"])


@router.get("", response_model=TemplateSettings)
async def get_template(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    return TemplateSettings(subject=s.subject, body=s.body, portfolio_link=s.portfolio_link, sender_name=s.sender_name)


@router.post("", response_model=TemplateSettings)
async def save_template(
    payload: TemplateSettings,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    s = await settings_store.get_user_settings(session, current_user.id)
    s.subject = payload.subject
    s.body = payload.body
    s.portfolio_link = payload.portfolio_link
    s.sender_name = payload.sender_name
    session.add(s)
    await session.commit()
    return payload


@profile_router.get("", response_model=ProfileDefaults)
async def get_profile(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    s = await settings_store.get_user_settings(session, current_user.id)
    return ProfileDefaults(
        default_batch_size=s.default_batch_size,
        default_city_radius_km=s.default_city_radius_km,
        default_daily_cap=s.default_daily_cap,
    )


@profile_router.post("", response_model=ProfileDefaults)
async def save_profile_defaults(
    payload: ProfileDefaults,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    s = await settings_store.get_user_settings(session, current_user.id)
    s.default_batch_size = payload.default_batch_size
    s.default_city_radius_km = payload.default_city_radius_km
    s.default_daily_cap = payload.default_daily_cap
    session.add(s)
    await session.commit()
    return payload
