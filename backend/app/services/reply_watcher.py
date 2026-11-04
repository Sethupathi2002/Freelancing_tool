"""Polls each user's own inbox (IMAP, same app password as their SMTP
account — connected via Account settings) for new messages and matches
senders against that user's contacted Contacts. Never marks anything read
(BODY.PEEK) and only ever reads INBOX.

Same reliability discipline as overture.py's queries: a stalled IMAP connection
must not be able to hang the poll loop, since this needs to keep running
unattended for as long as the backend is up.
"""
import asyncio
import email.utils
import imaplib
import logging

from sqlmodel import select

from app.config import settings
from app.database import async_session_maker
from app.models import Contact, MailboxState, User
from app.services import contacts as contacts_service
from app.services import settings_store
from app.services.crypto import decrypt

logger = logging.getLogger(__name__)

_QUERY_TIMEOUT_S = 30
_MAX_MESSAGES_PER_CYCLE = 300


def _max_uid(M: imaplib.IMAP4_SSL) -> int:
    status, data = M.uid("search", None, "ALL")
    if status != "OK" or not data or not data[0]:
        return 0
    return max(int(u) for u in data[0].split())


def _fetch_senders_since(
    imap_host: str, imap_port: int, imap_user: str, imap_password: str, last_uid: int | None
) -> tuple[list[str], int]:
    """Blocking IMAP work — returns (sender email addresses seen since the last
    checkpoint, new highest UID). Run via run_in_executor.

    `last_uid=None` means "no checkpoint yet" (first run ever): rather than
    fetching headers for the whole mailbox history, it just establishes the
    current high-water mark as the baseline and starts watching from there.
    We only care about replies to mail sent from now on.
    """
    M = imaplib.IMAP4_SSL(imap_host, imap_port)
    try:
        M.login(imap_user, imap_password)
        M.select("INBOX", readonly=True)

        if last_uid is None:
            return [], _max_uid(M)

        status, data = M.uid("search", None, f"UID {last_uid + 1}:*")
        if status != "OK" or not data or not data[0]:
            return [], last_uid

        uids = sorted(u for u in (int(x) for x in data[0].split()) if u > last_uid)[:_MAX_MESSAGES_PER_CYCLE]
        if not uids:
            return [], last_uid

        senders = []
        for uid in uids:
            status, msg_data = M.uid("fetch", str(uid), "(BODY.PEEK[HEADER.FIELDS (FROM)])")
            if status != "OK" or not msg_data or not msg_data[0]:
                continue
            header = msg_data[0][1].decode(errors="replace")
            _, addr = email.utils.parseaddr(header.replace("From:", "", 1).strip())
            if addr:
                senders.append(addr.lower())

        return senders, max(uids)
    finally:
        try:
            M.logout()
        except Exception:
            pass


async def check_once_for_user(user_id: str) -> int:
    """Runs one poll cycle scoped to a single user's own mailbox/checkpoint/
    contacts. Returns how many of that user's contacts got marked replied."""
    async with async_session_maker() as session:
        user_settings = await settings_store.get_user_settings(session, user_id)
        state = await session.get(MailboxState, user_id)
        last_uid = state.last_seen_uid if state else None

    if not user_settings.smtp_user or not user_settings.smtp_password_encrypted:
        return 0

    imap_password = decrypt(user_settings.smtp_password_encrypted)

    loop = asyncio.get_running_loop()
    try:
        senders, new_last_uid = await asyncio.wait_for(
            loop.run_in_executor(
                None,
                _fetch_senders_since,
                user_settings.imap_host,
                user_settings.imap_port,
                user_settings.smtp_user,
                imap_password,
                last_uid,
            ),
            timeout=_QUERY_TIMEOUT_S,
        )
    except asyncio.TimeoutError:
        logger.warning("IMAP poll timed out after %ss — will retry next cycle.", _QUERY_TIMEOUT_S)
        return 0
    except Exception:
        logger.warning("IMAP poll failed — will retry next cycle.", exc_info=True)
        return 0

    replied_count = 0
    async with async_session_maker() as session:
        if senders:
            result = await session.exec(
                select(Contact.email).where(Contact.user_id == user_id, Contact.email.in_(set(senders)))
            )
            matching_emails = set(result.all())
            for addr in matching_emails:
                if await contacts_service.mark_replied(session, user_id, addr):
                    replied_count += 1

        state = await session.get(MailboxState, user_id)
        if state is None:
            state = MailboxState(id=user_id, last_seen_uid=new_last_uid)
        else:
            state.last_seen_uid = max(state.last_seen_uid, new_last_uid)
        session.add(state)
        await session.commit()

    return replied_count


async def check_once() -> int:
    """Runs one poll cycle on behalf of every registered user."""
    async with async_session_maker() as session:
        result = await session.exec(select(User.id))
        user_ids = list(result.all())
    total = 0
    for user_id in user_ids:
        total += await check_once_for_user(user_id)
    return total


async def run_forever() -> None:
    while True:
        try:
            await check_once()
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.warning("Reply watcher cycle failed unexpectedly.", exc_info=True)
        await asyncio.sleep(settings.reply_check_interval_s)
