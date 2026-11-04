from datetime import date, datetime

from pydantic import BaseModel


class GeocodeRequest(BaseModel):
    query: str


class GeocodeResponse(BaseModel):
    lat: float
    lon: float
    display_name: str


class TemplateSettings(BaseModel):
    subject: str
    body: str
    portfolio_link: str
    sender_name: str


class ProfileDefaults(BaseModel):
    default_batch_size: int
    default_city_radius_km: float
    default_daily_cap: int


# --- Campaigns ---


class CampaignCityIn(BaseModel):
    name: str
    lat: float
    lon: float
    population: int | None = None


class CampaignTemplate(BaseModel):
    subject: str
    body: str


class CampaignCreateRequest(BaseModel):
    state_name: str
    cities: list[CampaignCityIn]
    business_type: str = "all"
    batch_size: int = 100
    city_radius_km: float = 8
    daily_cap: int = 400
    portfolio_link: str = ""
    sender_name: str = ""
    templates: dict[str, CampaignTemplate]


class CampaignCityOut(BaseModel):
    model_config = {"from_attributes": True}

    id: str
    name: str
    lat: float
    lon: float
    order_index: int
    status: str
    businesses_found: int
    emails_sent: int
    emails_failed: int


class CampaignLogOut(BaseModel):
    model_config = {"from_attributes": True}

    created_at: datetime
    level: str
    message: str


class CampaignOut(BaseModel):
    model_config = {"from_attributes": True}

    id: str
    state_name: str
    status: str
    business_type: str
    batch_size: int
    city_radius_km: float
    daily_cap: int
    sent_today: int
    sent_today_date: date
    portfolio_link: str
    sender_name: str
    templates: dict
    current_city_index: int
    total_found: int
    total_sent: int
    total_failed: int
    total_no_email: int
    total_already_contacted: int
    created_at: datetime
    updated_at: datetime


class CampaignDetailOut(CampaignOut):
    cities: list[CampaignCityOut]
    logs: list[CampaignLogOut]


class LeadMarkerOut(BaseModel):
    model_config = {"from_attributes": True}

    id: str
    name: str
    category: str
    website: str | None
    email: str | None
    address: str
    site_issues: str | None
    lat: float
    lon: float
    status: str
    created_at: datetime
