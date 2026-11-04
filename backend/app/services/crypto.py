"""Fernet symmetric encryption for credentials stored at rest — used for each
user's SMTP/IMAP app password now that they live in a shared Postgres DB
instead of one .env file on one machine."""
from cryptography.fernet import Fernet

from app.config import settings

_fernet = Fernet(settings.app_encryption_key.encode())


def encrypt(value: str) -> str:
    return _fernet.encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    return _fernet.decrypt(value.encode()).decode()
