"""Per-user resume file storage — one PDF per user at data/resumes/<user_id>.pdf."""
from pathlib import Path

from app.config import settings


def resume_path(user_id: str) -> Path:
    return Path(settings.resumes_dir) / f"{user_id}.pdf"
