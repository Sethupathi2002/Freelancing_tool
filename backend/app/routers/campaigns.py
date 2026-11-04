from fastapi import APIRouter, Depends, HTTPException
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models import CATEGORY_KEYS, Campaign, CampaignCity, CampaignLog, Lead, User
from app.schemas import CampaignCreateRequest, CampaignDetailOut, CampaignOut, LeadMarkerOut
from app.services import campaign_events
from app.services.auth import get_current_user
from app.services.campaign_runner import runner

router = APIRouter(prefix="/api/campaigns", tags=["campaigns"])


@router.post("", response_model=CampaignOut)
async def create_campaign(
    payload: CampaignCreateRequest,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    if not payload.cities:
        raise HTTPException(400, "At least one city is required")

    missing = [k for k in CATEGORY_KEYS if k not in payload.templates]
    if missing:
        raise HTTPException(400, f"Missing templates for categories: {', '.join(missing)}")

    campaign = Campaign(
        user_id=current_user.id,
        state_name=payload.state_name,
        status="running",
        business_type=payload.business_type,
        batch_size=payload.batch_size,
        city_radius_km=payload.city_radius_km,
        daily_cap=payload.daily_cap,
        portfolio_link=payload.portfolio_link,
        sender_name=payload.sender_name,
        templates={k: v.model_dump() for k, v in payload.templates.items()},
    )
    session.add(campaign)
    await session.flush()  # assigns campaign.id without ending the transaction

    for i, city in enumerate(payload.cities):
        session.add(
            CampaignCity(
                campaign_id=campaign.id,
                order_index=i,
                name=city.name,
                lat=city.lat,
                lon=city.lon,
                population=city.population,
            )
        )
    session.add(CampaignLog(campaign_id=campaign.id, message=f"Campaign created for {payload.state_name} — {len(payload.cities)} cities."))

    await session.commit()
    await session.refresh(campaign)

    runner.start(campaign.id)
    return campaign


@router.get("", response_model=list[CampaignOut])
async def list_campaigns(
    current_user: User = Depends(get_current_user), session: AsyncSession = Depends(get_session)
):
    result = await session.exec(
        select(Campaign).where(Campaign.user_id == current_user.id).order_by(Campaign.created_at.desc())
    )
    return list(result.all())


@router.get("/leads", response_model=list[LeadMarkerOut])
async def get_all_campaign_leads(
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    """Every lead ever produced by one of this user's campaigns, across all of
    them — powers the Pipeline map's full location picture (not just the
    subset that became a Contact). Registered before /{campaign_id} so "leads"
    isn't swallowed as a campaign id."""
    result = await session.exec(
        select(Lead)
        .where(Lead.user_id == current_user.id, Lead.campaign_id.is_not(None))
        .order_by(Lead.created_at.desc())
        .limit(3000)
    )
    return list(result.all())


@router.get("/{campaign_id}", response_model=CampaignDetailOut)
async def get_campaign(
    campaign_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    campaign = await session.get(Campaign, campaign_id)
    if campaign is None or campaign.user_id != current_user.id:
        raise HTTPException(404, "Campaign not found")

    cities_result = await session.exec(
        select(CampaignCity).where(CampaignCity.campaign_id == campaign_id).order_by(CampaignCity.order_index)
    )
    logs_result = await session.exec(
        select(CampaignLog).where(CampaignLog.campaign_id == campaign_id).order_by(CampaignLog.created_at.desc()).limit(50)
    )

    return CampaignDetailOut(
        **campaign.model_dump(),
        cities=list(cities_result.all()),
        logs=list(logs_result.all()),
    )


@router.get("/{campaign_id}/leads", response_model=list[LeadMarkerOut])
async def get_campaign_leads(
    campaign_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    campaign = await session.get(Campaign, campaign_id)
    if campaign is None or campaign.user_id != current_user.id:
        raise HTTPException(404, "Campaign not found")

    result = await session.exec(
        select(Lead).where(Lead.campaign_id == campaign_id).order_by(Lead.created_at.desc()).limit(1000)
    )
    return list(result.all())


@router.delete("/{campaign_id}")
async def delete_campaign(
    campaign_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    campaign = await session.get(Campaign, campaign_id)
    if campaign is None or campaign.user_id != current_user.id:
        raise HTTPException(404, "Campaign not found")
    if campaign.status not in ("completed", "stopped"):
        raise HTTPException(400, "Only completed or stopped campaigns can be deleted — stop it first.")

    # Cities/logs/leads are this campaign's own derived data — safe to remove.
    # Contact and SentEmail rows are the durable CRM/audit trail and are
    # deliberately left untouched even though they carry this campaign_id.
    cities_result = await session.exec(select(CampaignCity).where(CampaignCity.campaign_id == campaign_id))
    for city in cities_result.all():
        await session.delete(city)
    logs_result = await session.exec(select(CampaignLog).where(CampaignLog.campaign_id == campaign_id))
    for log in logs_result.all():
        await session.delete(log)
    leads_result = await session.exec(select(Lead).where(Lead.campaign_id == campaign_id))
    for lead in leads_result.all():
        await session.delete(lead)

    await session.delete(campaign)
    await session.commit()
    return {"deleted": True}


@router.post("/{campaign_id}/pause", response_model=CampaignOut)
async def pause_campaign(
    campaign_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    campaign = await session.get(Campaign, campaign_id)
    if campaign is None or campaign.user_id != current_user.id:
        raise HTTPException(404, "Campaign not found")
    if campaign.status not in ("running", "paused_daily_cap"):
        raise HTTPException(400, f"Cannot pause a campaign with status '{campaign.status}'")
    campaign.status = "paused_manual"
    session.add(campaign)
    campaign_events.log(session, campaign.id, "Paused by user.")
    await session.commit()
    await session.refresh(campaign)
    return campaign


@router.post("/{campaign_id}/resume", response_model=CampaignOut)
async def resume_campaign(
    campaign_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    campaign = await session.get(Campaign, campaign_id)
    if campaign is None or campaign.user_id != current_user.id:
        raise HTTPException(404, "Campaign not found")
    if campaign.status not in ("paused_manual", "paused_daily_cap"):
        raise HTTPException(400, f"Cannot resume a campaign with status '{campaign.status}'")
    campaign.status = "running"
    session.add(campaign)
    campaign_events.log(session, campaign.id, "Resumed by user.")
    await session.commit()
    await session.refresh(campaign)
    runner.start(campaign.id)
    return campaign


@router.post("/{campaign_id}/stop", response_model=CampaignOut)
async def stop_campaign(
    campaign_id: str,
    current_user: User = Depends(get_current_user),
    session: AsyncSession = Depends(get_session),
):
    campaign = await session.get(Campaign, campaign_id)
    if campaign is None or campaign.user_id != current_user.id:
        raise HTTPException(404, "Campaign not found")
    if campaign.status in ("stopped", "completed"):
        raise HTTPException(400, f"Campaign is already '{campaign.status}'")
    campaign.status = "stopped"
    session.add(campaign)
    campaign_events.log(session, campaign.id, "Stopped by user.")
    await session.commit()
    await session.refresh(campaign)
    return campaign
