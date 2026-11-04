import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import settings
from app.database import async_session_maker, init_db
from app.routers import account, campaign_ws, geocode, template, campaigns, contacts, jobs
from app.services import followup_scheduler, job_feed, reply_watcher
from app.services.auth import ensure_singleton_user
from app.services.campaign_runner import resume_all_on_startup, runner
from app.services.email_scraper import close_browser

_background_tasks: list[asyncio.Task] = []


@asynccontextmanager
async def lifespan(app: FastAPI):
    await init_db()
    async with async_session_maker() as session:
        await ensure_singleton_user(session)
    await resume_all_on_startup()
    _background_tasks.append(asyncio.create_task(reply_watcher.run_forever()))
    _background_tasks.append(asyncio.create_task(followup_scheduler.run_forever()))
    _background_tasks.append(asyncio.create_task(job_feed.run_forever()))
    yield
    for task in _background_tasks:
        task.cancel()
    for task in _background_tasks:
        try:
            await task
        except (asyncio.CancelledError, Exception):
            pass
    await runner.stop_all()
    await close_browser()


app = FastAPI(title="Freelance Lead Generator Pro", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_origin],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(account.router)
app.include_router(geocode.router)
app.include_router(template.router)
app.include_router(template.profile_router)
app.include_router(campaigns.router)
app.include_router(campaign_ws.router)
app.include_router(contacts.router)
app.include_router(jobs.router)


@app.get("/api/health")
async def health():
    return {"status": "ok", "max_emails_per_run": settings.max_emails_per_run}
