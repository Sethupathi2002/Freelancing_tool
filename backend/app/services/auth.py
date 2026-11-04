"""Single-user mode: the app operates as exactly one implicit user.

No login, no session cookie — `get_current_user`/`get_current_user_ws` are
still `Depends`-injected everywhere (unchanged call sites throughout the
routers) so every existing `current_user.id`-scoped query keeps working
unmodified, but they now resolve to a singleton user seeded once at startup
instead of reading a cookie. The singleton reuses the first existing `User`
row if one is present, so all pre-existing data (campaigns, leads, contacts,
resume file, settings) stays attached to the same id across restarts —
never regenerate a fresh id on an existing install.
"""
from fastapi import Depends, WebSocket
from sqlmodel import select
from sqlmodel.ext.asyncio.session import AsyncSession

from app.database import get_session
from app.models import User

_singleton_user_id: str | None = None


async def ensure_singleton_user(session: AsyncSession) -> User:
    global _singleton_user_id
    result = await session.exec(select(User).order_by(User.created_at).limit(1))
    user = result.first()
    if user is None:
        user = User(email="you@local")
        session.add(user)
        await session.commit()
        await session.refresh(user)
    _singleton_user_id = user.id
    return user


async def get_current_user(db: AsyncSession = Depends(get_session)) -> User:
    assert _singleton_user_id is not None, "ensure_singleton_user() must run before any request"
    user = await db.get(User, _singleton_user_id)
    assert user is not None
    return user


async def get_current_user_ws(websocket: WebSocket, db: AsyncSession = Depends(get_session)) -> User | None:
    if _singleton_user_id is None:
        return None
    return await db.get(User, _singleton_user_id)
