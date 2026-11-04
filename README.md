# Freelance Lead Generator Pro

Find local businesses that have a website but could use your help, grab a
contact email, and send a personalized outreach email — built entirely on
free data sources (Overture Maps + Nominatim) and your own SMTP account.

## Stack

- **Backend:** FastAPI (Python 3.12) + SQLite (via SQLModel) for leads/sent
  history, a JSON file for the email template/settings.
- **Frontend:** Next.js 16 (App Router, TypeScript, Tailwind CSS v4) +
  Leaflet/OpenStreetMap for the map.
- **Data sources:** Overture Maps' open Places dataset (business search) and
  Nominatim (geocoding) — both free, no API key required.

## Project layout

```
backend/
  app/
    main.py            FastAPI app, CORS, background tasks, router wiring
    config.py           .env-backed settings
    database.py          SQLite engine/session
    models.py            Lead, SentEmail, Campaign(+City/Log), Contact, MailboxState
    schemas.py            request/response models
    routers/             geocode, search, template (+profile), send, campaigns, contacts
    services/             overture, divisions, campaign_runner, site_quality, contacts,
                           reply_watcher, followup_scheduler, overpass (unused, kept
                           for reference), geocode, email_scraper, email_sender,
                           settings_store
  data/                  leads.db + settings.json + profile.json (runtime, gitignored)
frontend/
  app/page.tsx           Quick Launch (home) — one state name, one click, smart defaults
  app/search/             manual single-location search (the original flow)
  app/campaign/           full campaign customization (cities, per-category templates,
                           limits) + [id] dashboard
  app/pipeline/            CRM: contact status, reply tracking, follow-up settings
  components/             MapPicker, SearchControls, ResultsTable, TemplateEditor,
                           SendPanel, CityDiscovery, CampaignTemplateEditor, NavBar
  lib/                    api client, types, personalize()
```

## Setup

### Backend

```bash
cd backend
python3.12 -m venv .venv        # 3.12 recommended — SQLModel/Pydantic
source .venv/bin/activate       # don't yet fully support 3.14's new annotation model
pip install -r requirements.txt
python -m playwright install chromium   # headless browser for JS-rendered sites
cp .env.example .env
# edit .env: fill in SMTP_HOST/SMTP_USER/SMTP_PASSWORD (see comments in the file)
uvicorn app.main:app --reload --port 8000
```

### Frontend

```bash
cd frontend
npm install
cp .env.local.example .env.local   # NEXT_PUBLIC_API_URL, defaults to localhost:8000
npm run dev
```

Open http://localhost:3000 — lands on **Quick Launch**. Manual single-location
search is at `/search`, full campaign customization at `/campaign`, the CRM
at `/pipeline`.

## Quick Launch (the fast path)

Type a state, hit "Find cities," hit "Launch campaign" — two inputs, two
clicks. It auto-selects the top 20 cities by population, and reuses your
saved template (`/api/template`, same one `/search`'s template editor saves)
for every category plus your saved defaults (`/api/profile`: batch size,
city radius, daily cap) — nothing to configure the first time beyond writing
one template. "Customize" hands off to `/campaign` (with the state name
carried over) for per-category templates, reviewing/deselecting individual
cities, or changing limits.

## How the manual search works (`/search`)

1. **Pick a location** — type a place name and hit "Locate" (geocoded via
   Nominatim), or click anywhere on the map to drop a pin.
2. **Search this area** — queries Overture Maps' open Places dataset for
   every business (shops, offices, restaurants, health, hotels, education, or
   "all") within the chosen radius, whether or not it has a website. Overture
   merges OpenStreetMap with Meta and Microsoft business-page data, so
   coverage is dramatically denser than OSM alone. For email discovery: uses
   an email Overture already has on file if present, otherwise visits the
   business's website (homepage + a couple of likely contact pages) with a
   fast static fetch, falling back to a headless-browser render of the
   homepage (catches JavaScript-rendered contact info) if that finds nothing.
3. **Review & select** — the results table shows what was found; edit any
   email by hand, or click "Find email" to retry a site that came back
   empty. Businesses you've already emailed (tracked in `leads.db`) are
   flagged, and sites with a detected quality issue show a small ⚠ badge
   (hover for specifics).
4. **Edit your template** — subject/body support `{{business_name}}`,
   `{{business_type}}`, `{{website}}`, `{{site_issue}}`, `{{portfolio_link}}`,
   `{{sender_name}}`. The preview panel shows exactly what the selected
   business would receive.
5. **Send** — sends one email at a time over your configured SMTP account,
   with a short delay between each (`SEND_DELAY_SECONDS`) and a hard cap per
   click (`MAX_EMAILS_PER_RUN`), to stay within provider limits and avoid
   spam flags. Requires an inline confirmation before anything goes out.
   Unsubscribed contacts (see Pipeline below) are silently skipped even if
   selected.

## Site-quality personalization

While scraping a business's homepage for an email, the same HTML is checked
for three cheap, real signals of an outdated site (`site_quality.py`): no
HTTPS, no mobile viewport meta tag, or a stale copyright year (3+ years
old). Feeds the `{{site_issue}}` placeholder — "your site isn't optimized
for mobile visitors" reads as a specific, credible reason to reach out;
"I noticed your online presence" doesn't. No extra requests — reads the page
that was already being fetched to look for an email.

## State campaigns (automated, multi-city)

`/campaign` runs the single-search flow above automatically across every city
in a state, autonomously, over as many days as it takes:

1. **Pick a state** ("Tamil Nadu", "Texas") — cities are discovered via
   Overture's `division` dataset (same free source as the business search),
   sorted city/town-class first and by population. Review and deselect any
   you don't want before launching.
2. **Set a template per business category** (shops, restaurants, health,
   offices, hotels, education, everything-else) — each gets its own
   subject/body, so a restaurant and a law office don't get the same pitch.
3. **Launch** — each city is adaptively tiled into ~`batch_size`-business
   blocks (a quadtree: start with one tile covering the city, split into 4
   quadrants only where a tile hits the block-size cap, so dense downtowns
   subdivide and small towns stay a single block). Each block is searched,
   emails found (Overture's own data first, then scraping), categorized, and
   sent through that category's template — then it moves to the next block,
   then the next city.
4. **Daily pacing, no 24/7 backend required.** The campaign paces itself to
   `daily_cap` sends/day and pauses itself when it hits that. Progress
   (current city, current tile, today's count) is persisted after every
   block, so it doesn't need to run continuously — it needs to run
   *whenever the backend happens to be up*. Every backend startup
   automatically resumes any `running`/`paused_daily_cap` campaign exactly
   where it left off; a calendar-day rollover resets the counter and it just
   keeps going. A campaign you explicitly `Pause` or `Stop` stays that way
   across restarts — only unpaused, unstopped campaigns auto-resume.
5. **Dashboard** at `/campaign/<id>` polls every 5s: overall progress,
   per-city stats, an activity log, and Pause/Resume/Stop controls.

Reuses the exact same search/scrape/send pipeline as the single-search flow
(`overture.py`, `email_scraper.py`, `email_sender.py`) — nothing about email
discovery or sending is different, just the orchestration around it.

**This is the highest-volume path through the app** — read "Before you send
real emails" below even more carefully before launching one. A `daily_cap`
above ~450 risks a free Gmail account getting flagged; the default (400) is
deliberately conservative.

## Reply detection, follow-ups, and the Pipeline (`/pipeline`)

Sending is only half the point — the tool now closes the loop after a send:

- **Every send** (manual or campaign) upserts a `Contact` row (one per email
  address, `contacts.py`) — the CRM record independent of any one search.
- **Reply detection** (`reply_watcher.py`) polls the same inbox you send from
  over IMAP — literally the same app password already in `SMTP_PASSWORD`,
  no separate setup — every `REPLY_CHECK_INTERVAL_S` (default 5 min), matches
  senders against contacted `Contact`s, and flips matching ones to
  "replied." Read-only (`BODY.PEEK`, nothing ever marked read), `INBOX` only.
  On first-ever run it doesn't scan your whole mailbox history (this
  account had 4800+ messages when this was built — a naive full scan took
  minutes) — it just notes the current high-water mark and watches forward
  from there.
- **Follow-ups** (`followup_scheduler.py`, **off by default** — enable in
  Pipeline settings) auto-send one global follow-up template to contacts who
  haven't replied after `FOLLOWUP_DELAY_DAYS` (default 4), up to
  `FOLLOWUP_MAX_COUNT` times (default 2).
- **Pipeline page** — every contact, filterable by status (contacted →
  replied is automatic; interested/meeting booked/won/lost/not interested/
  unsubscribed are yours to set by hand), with a notes field and a "Check
  replies now" button for an on-demand poll instead of waiting for the
  next automatic cycle. **Marking a contact "unsubscribed" actually
  suppresses them** — both `/search`'s send and campaigns silently skip a
  suppressed address even if reselected, which is the real enforcement
  behind the older "already contacted" flag (that one only warns; this one
  blocks).

Both watchers run as background loops from the app's `lifespan` (same
pattern as the campaign engine's `resume_all_on_startup`) and share its
"never let one stalled network call hang the whole process" discipline —
every IMAP call is wrapped in a hard `asyncio.wait_for` too.

## Before you send real emails

This is a cold-outreach tool — a few things worth doing before you use it on
real businesses:

- **Send from an account that's genuinely yours**, with a `From` name/email
  people can actually reply to. Don't spoof identity.
- **Comply with applicable law** — CAN-SPAM (US), GDPR/PECR (EU/UK), or your
  local equivalent generally require: honest sender identification, no
  misleading subject lines, and a way to opt out of future emails. Consider
  adding an opt-out line to your template body.
- **Respect removal requests — for real, not just by convention.** Mark
  anyone who asks not to be contacted again "Unsubscribed" in the Pipeline
  (`/pipeline`). Unlike the "already contacted" flag (informational only),
  unsubscribed contacts are actively skipped by every send path, even if
  reselected.
- **Keep volumes modest.** The defaults (40/run, 2s apart) are deliberately
  conservative — most free SMTP providers (e.g. Gmail) also cap daily sends
  (~500/day), and blasting past that risks your account getting flagged.

## Known limitations

- **Searches are slow — 1-2+ minutes in dense areas.** Overture's data is
  dense enough that most results have a website, so most results also need
  live scraping (static fetch, sometimes a headless-browser render). That's
  the real cost of the much better hit rate versus the old OSM-only search
  (which was fast but mostly empty). Tunable in `.env`: lower `MAX_RESULTS`
  and `PLACE_FETCH_LIMIT` for a faster/shallower search, or raise
  `SCRAPE_CONCURRENCY` (more parallel requests) if your machine can take it.
- Email discovery is still best-effort — even with the headless-browser
  fallback, it will miss emails hidden behind a contact form (no address in
  the page at all) or using non-standard obfuscation (e.g. "name [at] domain
  [dot] com").
- Data density genuinely varies by region — Overture is far denser than OSM
  almost everywhere, but a small town will still show fewer results than a
  city center, because there's less to find, not because of a search limit.
- `backend/app/services/overpass.py` (the original OSM/Overpass-based
  search) is no longer wired into the app — kept in the repo in case it's
  useful again, but not imported anywhere.
- Overture query latency is genuinely variable, not just "slow" — during
  testing a query occasionally didn't return for 60s+ with no error. Every
  Overture call (`overture.py`, `divisions.py`) now has an explicit S3
  connect/request timeout plus a 90s hard `asyncio.wait_for` ceiling; past
  that it logs a warning and treats the tile as empty rather than hanging.
  For a campaign this means a single unlucky tile is occasionally skipped
  (lossy) instead of ever freezing the whole run (which matters far more for
  something meant to run unattended for days).
- Campaign city tiling uses a fixed circular `city_radius_km` around each
  city's center point, not its real administrative boundary — a large or
  oddly-shaped city may have areas outside that radius never searched.
  Increase `city_radius_km` for bigger cities if you notice this.
- Reply detection only checks `INBOX` — a reply Gmail auto-files to Spam
  (more likely for a sender with little prior history with that address)
  won't be seen. Not solved automatically; check Spam by hand occasionally
  early on.
- Follow-ups use one global template, not one per category — the category
  templates are only used for the first email. Extending that is the same
  pattern as the original per-category work if you want it.
- The Pipeline's "interested/meeting booked/won/lost/not interested" statuses
  are entirely manual — only "replied" (via IMAP) is detected automatically.
  There's no reply *content* analysis; presence of any reply is the signal.
