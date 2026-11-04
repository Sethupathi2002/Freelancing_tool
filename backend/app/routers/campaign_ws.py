"""Live campaign progress over WebSocket — see app/services/campaign_events.py
for the pub/sub this subscribes to.

Deliberately does NOT use `Depends(get_session)` — that dependency holds its
DB connection open for the entire lifetime of the request handler, and this
handler's lifetime is the whole WebSocket connection (potentially hours, as
long as a campaign detail page tab stays open). Holding a pooled connection
that long is what exhausted the pool (`QueuePool limit ... reached`) once
enough tabs/reconnects accumulated. The DB is only actually needed for the
one-time ownership check at connect time, so that gets its own short-lived
session that closes immediately, before the streaming loop begins.
"""
from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.database import async_session_maker
from app.models import Campaign
from app.services import campaign_events
from app.services.auth import get_current_user_ws

router = APIRouter(tags=["campaign-ws"])


@router.websocket("/ws/campaigns/{campaign_id}")
async def campaign_ws(websocket: WebSocket, campaign_id: str):
    async with async_session_maker() as session:
        user = await get_current_user_ws(websocket, session)
        campaign = await session.get(Campaign, campaign_id) if user else None
        authorized = user is not None and campaign is not None and campaign.user_id == user.id

    if not authorized:
        await websocket.close(code=1008)
        return

    await websocket.accept()
    queue = campaign_events.subscribe(campaign_id)
    try:
        while True:
            event = await queue.get()
            await websocket.send_json(event)
    except WebSocketDisconnect:
        pass
    finally:
        campaign_events.unsubscribe(campaign_id, queue)
