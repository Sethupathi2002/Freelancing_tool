from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env", env_file_encoding="utf-8", extra="ignore", protected_namespaces=("model_",)
    )

    max_emails_per_run: int = 40
    send_delay_seconds: float = 2.0
    max_results: int = 150
    place_fetch_limit: int = 200
    scrape_concurrency: int = 8

    frontend_origin: str = "http://localhost:3000"
    database_url: str = "postgresql+asyncpg://freelance:freelance@localhost:5432/freelance"

    # Encrypts each user's SMTP/IMAP app password at rest (Fernet, symmetric).
    # Generate one with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    # Required — no default, since a missing key must fail loudly rather than
    # silently storing credentials with a key nobody wrote down.
    app_encryption_key: str

    reply_check_interval_s: int = 300

    # Follow-ups
    followup_check_interval_s: int = 3600
    followup_delay_days: int = 4
    followup_max_count: int = 2

    # Job feed
    job_feed_check_interval_s: int = 1800
    job_apply_daily_cap: int = 10
    resumes_dir: str = "./data/resumes"


settings = Settings()
