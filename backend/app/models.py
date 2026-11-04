import uuid
from datetime import date, datetime, timezone

from sqlalchemy import JSON, Column, UniqueConstraint
from sqlmodel import SQLModel, Field


def _uuid() -> str:
    return str(uuid.uuid4())


def _now() -> datetime:
    """UTC "wall clock" time, stored naive (no tzinfo) — Postgres columns here are
    plain TIMESTAMP (no timezone), and asyncpg errors on mixing aware/naive
    datetimes. Frontend code already assumes stored timestamps are UTC and appends
    "Z" itself when parsing, so this keeps that existing contract intact rather
    than switching every column to TIMESTAMPTZ and every frontend Date parse."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _today() -> date:
    return datetime.now(timezone.utc).date()


CATEGORY_KEYS = ["shop", "restaurant", "health", "office", "hotel", "education", "other"]


class Lead(SQLModel, table=True):
    id: str = Field(default_factory=_uuid, primary_key=True)
    user_id: str = Field(index=True)
    search_id: str = Field(index=True)
    campaign_id: str | None = Field(default=None, index=True)
    name: str
    category: str
    website: str | None = None
    address: str = ""
    lat: float
    lon: float
    email: str | None = None
    site_issues: str | None = None  # comma-joined codes, e.g. "no_https,not_mobile_friendly"
    status: str = "found"  # found|no_email|skipped|already_contacted|sent|failed — only meaningfully set by the campaign runner
    created_at: datetime = Field(default_factory=_now)


class SentEmail(SQLModel, table=True):
    id: str = Field(default_factory=_uuid, primary_key=True)
    user_id: str = Field(index=True)
    lead_id: str | None = Field(default=None, index=True)
    campaign_id: str | None = Field(default=None, index=True)
    recipient_email: str = Field(index=True)
    recipient_name: str = ""
    subject: str
    body: str
    status: str  # "sent" | "failed"
    error: str | None = None
    sent_at: datetime = Field(default_factory=_now)


class Campaign(SQLModel, table=True):
    id: str = Field(default_factory=_uuid, primary_key=True)
    user_id: str = Field(index=True)
    state_name: str
    status: str = "draft"  # draft|running|paused_daily_cap|paused_manual|stopped|completed
    business_type: str = "all"
    batch_size: int = 100
    city_radius_km: float = 8
    daily_cap: int = 400
    sent_today: int = 0
    sent_today_date: date = Field(default_factory=_today)
    portfolio_link: str = ""
    sender_name: str = ""
    templates: dict = Field(default_factory=dict, sa_column=Column(JSON))
    current_city_index: int = 0
    current_block: dict | None = Field(default=None, sa_column=Column(JSON))
    total_found: int = 0
    total_sent: int = 0
    total_failed: int = 0
    total_no_email: int = 0
    total_already_contacted: int = 0
    created_at: datetime = Field(default_factory=_now)
    updated_at: datetime = Field(default_factory=_now)


class CampaignCity(SQLModel, table=True):
    id: str = Field(default_factory=_uuid, primary_key=True)
    campaign_id: str = Field(index=True)
    order_index: int
    name: str
    lat: float
    lon: float
    population: int | None = None
    status: str = "pending"  # pending|in_progress|done
    businesses_found: int = 0
    emails_sent: int = 0
    emails_failed: int = 0


class CampaignLog(SQLModel, table=True):
    id: str = Field(default_factory=_uuid, primary_key=True)
    campaign_id: str = Field(index=True)
    created_at: datetime = Field(default_factory=_now)
    level: str = "info"  # info|warning|error
    message: str


CONTACT_STATUSES = [
    "contacted",
    "replied",
    "interested",
    "meeting_booked",
    "won",
    "lost",
    "not_interested",
    "unsubscribed",
]


class Contact(SQLModel, table=True):
    """One row per unique (user, email address) ever contacted — the CRM anchor.

    Independent of any single search/campaign: reply detection, follow-ups,
    and the pipeline page all read and write this table. Uniqueness is
    per-user, not global — two different users may both have contacted the
    same address.
    """

    __table_args__ = (UniqueConstraint("user_id", "email", name="uq_contact_user_email"),)

    id: str = Field(default_factory=_uuid, primary_key=True)
    user_id: str = Field(index=True)
    email: str = Field(index=True)
    name: str = ""
    website: str | None = None
    category: str = ""
    status: str = "contacted"
    notes: str = ""
    lat: float | None = None
    lon: float | None = None
    first_contacted_at: datetime = Field(default_factory=_now)
    last_contacted_at: datetime = Field(default_factory=_now)
    last_reply_at: datetime | None = None
    follow_up_count: int = 0
    campaign_id: str | None = None


class MailboxState(SQLModel, table=True):
    """One row per user, tracking their IMAP sync position so the reply
    watcher only ever looks at messages it hasn't already processed for that
    user's inbox. `id` is the user's own id — one-to-one, no separate key."""

    id: str = Field(primary_key=True)  # == User.id
    last_seen_uid: int = 0
    updated_at: datetime = Field(default_factory=_now)


class JobLead(SQLModel, table=True):
    """One row per (user, job/gig posting) discovered by the job feed watcher.

    Deduped on (user_id, source, external_id) across polls — scoped per user
    since different users have different keywords/caps/decisions for the
    same posting. `status` tracks whether a contact email was found and, if
    so, whether an application was sent.
    """

    __table_args__ = (
        UniqueConstraint("user_id", "source", "external_id", name="uq_joblead_user_source_external_id"),
    )

    id: str = Field(default_factory=_uuid, primary_key=True)
    user_id: str = Field(index=True)
    source: str = Field(index=True)  # remoteok | remotive | weworkremotely | hn_freelance
    external_id: str = Field(index=True)
    title: str
    company: str = ""
    description: str = ""
    url: str = ""
    posted_at: datetime | None = None
    matched_keyword: str = ""
    email: str | None = None
    status: str = "found"  # found | applied | failed | no_email
    error: str | None = None
    discovered_at: datetime = Field(default_factory=_now)


class User(SQLModel, table=True):
    """Single-user mode: exactly one row, seeded once at startup and reused
    across restarts — see app/services/auth.py. `hashed_password` is a
    leftover from the removed login system, kept nullable rather than
    dropped so the column doesn't need a migration on top of a migration."""

    id: str = Field(default_factory=_uuid, primary_key=True)
    email: str = Field(unique=True, index=True)
    hashed_password: str | None = None
    created_at: datetime = Field(default_factory=_now)


DEFAULT_TEMPLATE_SUBJECT = "Quick idea for {{business_name}}'s website"
DEFAULT_TEMPLATE_BODY = (
    "Hi {{business_name}} team,\n\n"
    "I came across your business while looking at {{business_type}} in the area and noticed "
    "a few quick wins for your online presence.\n\n"
    "Here's a bit of my work: {{portfolio_link}}\n\n"
    "Would you be open to a short chat this week?\n\n"
    "Best,\n{{sender_name}}"
)
DEFAULT_FOLLOWUP_SUBJECT = "Following up — {{business_name}}"
DEFAULT_FOLLOWUP_BODY = (
    "Hi {{business_name}} team,\n\n"
    "Just following up on my note below in case it got buried — still happy to help if useful.\n\n"
    "Best,\n{{sender_name}}\n\n{{portfolio_link}}"
)
DEFAULT_JOB_APPLICATION_SUBJECT = "Application: {{job_title}}"
DEFAULT_JOB_APPLICATION_BODY = (
    "Hi {{company_name}} team,\n\n"
    "I saw your listing for {{job_title}} and wanted to reach out — I think I'd be a good fit.\n\n"
    "A bit of my work: {{portfolio_link}}\nHappy to send my resume or more detail on request.\n\n"
    "Would love to chat if it's a fit.\n\nBest,\n{{sender_name}}"
)


class UserSettings(SQLModel, table=True):
    """One row per user — replaces the old global settings.json/profile.json
    files. `id` is the user's own id (one-to-one)."""

    id: str = Field(primary_key=True)  # == User.id

    # Main outreach template (used by /search and as Quick Launch's per-category seed)
    subject: str = DEFAULT_TEMPLATE_SUBJECT
    body: str = DEFAULT_TEMPLATE_BODY
    portfolio_link: str = "https://your-portfolio.com"
    sender_name: str = "Your Name"

    # Quick Launch defaults
    default_batch_size: int = 100
    default_city_radius_km: float = 8
    default_daily_cap: int = 400

    # Follow-ups (opt-in)
    followups_enabled: bool = False
    followup_subject: str = DEFAULT_FOLLOWUP_SUBJECT
    followup_body: str = DEFAULT_FOLLOWUP_BODY

    # Job feed (opt-in) — matches against `roles`/`skills` below, not a
    # separately maintained keyword list.
    job_feed_enabled: bool = False
    job_application_subject: str = DEFAULT_JOB_APPLICATION_SUBJECT
    job_application_body: str = DEFAULT_JOB_APPLICATION_BODY

    # Per-user email account (Phase 4) — required before any send (manual,
    # campaign, follow-up, or job application) can go out. Password is
    # encrypted at rest — see app/services/crypto.py.
    smtp_host: str = "smtp.gmail.com"
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password_encrypted: str | None = None
    smtp_from_name: str = ""
    imap_host: str = "imap.gmail.com"
    imap_port: int = 993

    # Freelancer profile — feeds template personalization and job-feed
    # keyword suggestions.
    roles: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    skills: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    experience_years: int | None = None
    bio: str = ""

    # Work type (multi-select: development/testing/support/design/other) and
    # a free-text stack/tools summary — both feed template personalization
    # (the {{stack}} placeholder) and, for work_types, job-feed keyword
    # matching alongside roles/skills.
    work_types: list[str] = Field(default_factory=list, sa_column=Column(JSON))
    stack: str = ""
