"""SMTP email sending, one at a time with a delay to stay within provider limits.

Takes explicit credentials rather than reading them from global config, since
each user connects their own SMTP account (see app/routers/account.py) —
there's no single server-wide mailbox to fall back to.
"""
import asyncio
from pathlib import Path

import aiosmtplib
from email.mime.application import MIMEApplication
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText

from app.config import settings
from app.services.site_quality import ISSUE_PHRASES


def _site_issue_phrase(recipient: dict) -> str:
    raw = recipient.get("site_issues")
    if not raw:
        return ""
    first_code = raw.split(",")[0].strip()
    return ISSUE_PHRASES.get(first_code, "")


def _audit_bullets(recipient: dict) -> str:
    """Every detected site issue (not just the first, unlike {{site_issue}}),
    one per line — a concrete "here's what I actually looked at" list instead
    of a single vague clause. Empty string (not even a blank line) when
    nothing was detected, so the template still reads fine either way."""
    raw = recipient.get("site_issues")
    if not raw:
        return ""
    lines = []
    for code in raw.split(","):
        phrase = ISSUE_PHRASES.get(code.strip())
        if phrase:
            lines.append(f"- {phrase[0].upper()}{phrase[1:]}")
    return "\n".join(lines)


def _personalize(template: str, recipient: dict, portfolio_link: str, sender_name: str, stack: str = "") -> str:
    return (
        template.replace("{{business_name}}", recipient.get("name") or "there")
        .replace("{{business_type}}", recipient.get("category") or "")
        .replace("{{website}}", recipient.get("website") or "")
        .replace("{{site_issue}}", _site_issue_phrase(recipient))
        .replace("{{audit_bullets}}", _audit_bullets(recipient))
        .replace("{{job_title}}", recipient.get("job_title") or "")
        .replace("{{company_name}}", recipient.get("company_name") or "there")
        .replace("{{portfolio_link}}", portfolio_link)
        .replace("{{sender_name}}", sender_name)
        .replace("{{stack}}", stack)
    )


async def send_bulk_emails(
    *,
    smtp_host: str,
    smtp_port: int,
    smtp_user: str,
    smtp_password: str,
    recipients: list[dict],
    subject_template: str,
    body_template: str,
    smtp_from_name: str = "Freelancer",
    portfolio_link: str = "",
    sender_name: str = "",
    stack: str = "",
    attachment_path: str | None = None,
) -> list[dict]:
    results = []
    from_name = sender_name or smtp_from_name

    attachment_bytes = None
    attachment_filename = None
    attachment_subtype = None
    if attachment_path:
        path = Path(attachment_path)
        if path.exists():
            attachment_bytes = path.read_bytes()
            attachment_filename = path.name
            attachment_subtype = path.suffix.lstrip(".").lower() or "octet-stream"

    smtp = aiosmtplib.SMTP(hostname=smtp_host, port=smtp_port, start_tls=True)
    await smtp.connect()
    await smtp.login(smtp_user, smtp_password)

    try:
        for recipient in recipients:
            subject = _personalize(subject_template, recipient, portfolio_link, from_name, stack)
            body = _personalize(body_template, recipient, portfolio_link, from_name, stack)
            msg = MIMEMultipart()
            msg["From"] = f"{from_name} <{smtp_user}>"
            msg["To"] = recipient["email"]
            msg["Subject"] = subject
            msg.attach(MIMEText(body, "plain"))
            if attachment_bytes is not None:
                part = MIMEApplication(attachment_bytes, _subtype=attachment_subtype, Name=attachment_filename)
                part["Content-Disposition"] = f'attachment; filename="{attachment_filename}"'
                msg.attach(part)

            try:
                await smtp.send_message(msg)
                results.append(
                    {"email": recipient["email"], "name": recipient.get("name", ""), "status": "sent", "error": None}
                )
            except aiosmtplib.SMTPException as exc:
                results.append(
                    {
                        "email": recipient["email"],
                        "name": recipient.get("name", ""),
                        "status": "failed",
                        "error": str(exc),
                    }
                )

            await asyncio.sleep(settings.send_delay_seconds)
    finally:
        await smtp.quit()

    return results
