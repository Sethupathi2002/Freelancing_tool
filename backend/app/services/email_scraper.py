"""Best-effort email discovery by reading a business's own public website.

Two passes: a fast static HTTP GET (works for most sites), falling back to a
headless-browser render (catches contact info that only appears after
JavaScript runs) when the static pass finds nothing.
"""
import asyncio
import re
from typing import NamedTuple
from urllib.parse import urljoin

import httpx
from playwright.async_api import Browser, Playwright, async_playwright

from app.services.site_quality import detect_site_issues


class ScrapeResult(NamedTuple):
    email: str | None
    site_issues: list[str]

EMAIL_RE = re.compile(r"[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+\.[a-zA-Z0-9-.]+")
MAILTO_RE = re.compile(r"""href\s*=\s*["']mailto:([^"'?]+)""", re.IGNORECASE)

# Form-field hint text like placeholder="user@gmail.com" or value="you@example.com"
# looks exactly like a real address to the regex above; strip it before matching.
_ATTR_HINT_RE = re.compile(r"""(?:placeholder|value)\s*=\s*("[^"]*"|'[^']*')""", re.IGNORECASE)

# Placeholder / tracking-script / template addresses that show up constantly
# and are never the business's real contact address.
IGNORE_DOMAINS = {
    "example.com", "sentry.io", "wixpress.com", "godaddy.com", "schema.org",
    "w3.org", "yourdomain.com", "email.com", "domain.com", "sentry-next.wixpress.com",
}
IGNORE_LOCAL_PREFIXES = ("noreply", "no-reply", "donotreply", "do-not-reply")
IGNORE_EXTENSIONS = (".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".css", ".js")

CONTACT_PATHS = ["", "/contact", "/contact-us", "/about", "/about-us"]
USER_AGENT = "Mozilla/5.0 (compatible; FreelanceLeadGeneratorPro/1.0; local desktop tool)"

BROWSER_CONCURRENCY = 8
BROWSER_NAV_TIMEOUT_MS = 8_000


def _normalize_url(website: str | None) -> str | None:
    if not website:
        return None
    website = website.strip()
    if not website.startswith(("http://", "https://")):
        website = "https://" + website
    return website


def _is_valid_email(email: str) -> bool:
    local, _, domain = email.partition("@")
    if not domain or domain in IGNORE_DOMAINS:
        return False
    if local.startswith(IGNORE_LOCAL_PREFIXES):
        return False
    if domain.endswith(IGNORE_EXTENSIONS):
        return False
    # Reject "package@1.2.3"-style false positives from JS bundle comments/sourcemaps:
    # a real TLD is always alphabetic (e.g. .com, .in), never a version-number segment.
    tld = domain.rsplit(".", 1)[-1]
    if not tld.isalpha() or len(tld) < 2:
        return False
    return True


def _best_email(html: str) -> str | None:
    """Pick the most likely contact email out of a page's HTML, if any."""
    html = _ATTR_HINT_RE.sub("", html)

    # mailto: links are an explicit, designed contact signal — prefer them.
    mailto_emails = {m.strip().lower() for m in MAILTO_RE.findall(html)}
    mailto_emails = {e for e in mailto_emails if _is_valid_email(e)}
    if mailto_emails:
        return sorted(mailto_emails, key=len)[0]

    generic_emails = {m.strip().strip(".").lower() for m in EMAIL_RE.findall(html)}
    generic_emails = {e for e in generic_emails if _is_valid_email(e)}
    if generic_emails:
        return sorted(generic_emails, key=len)[0]

    return None


async def _find_email_static(base: str, max_pages: int, timeout: float) -> ScrapeResult:
    issues: list[str] = []
    issues_captured = False
    async with httpx.AsyncClient(
        headers={"User-Agent": USER_AGENT}, timeout=timeout, follow_redirects=True
    ) as client:
        checked = 0
        for path in CONTACT_PATHS:
            if checked >= max_pages:
                break
            url = urljoin(base, path)
            try:
                resp = await client.get(url)
                checked += 1
                if resp.status_code >= 400:
                    continue
                if not issues_captured:
                    # Site-quality signals from whichever page loads first (usually the
                    # homepage, since it's checked first) — not worth re-deriving per path.
                    issues = detect_site_issues(resp.text, str(resp.url))
                    issues_captured = True
                email = _best_email(resp.text)
                if email:
                    return ScrapeResult(email, issues)
            except httpx.HTTPError:
                continue
    return ScrapeResult(None, issues)


class _BrowserPool:
    """One shared headless Chromium instance, reused across scrape calls."""

    def __init__(self) -> None:
        self._playwright: Playwright | None = None
        self._browser: Browser | None = None
        self._lock = asyncio.Lock()
        self.semaphore = asyncio.Semaphore(BROWSER_CONCURRENCY)

    async def get(self) -> Browser | None:
        async with self._lock:
            if self._browser is None:
                try:
                    self._playwright = await async_playwright().start()
                    self._browser = await self._playwright.chromium.launch(headless=True)
                except Exception:
                    # Browser binaries missing or failed to launch — fall back to
                    # static-only scraping rather than breaking the whole search.
                    return None
        return self._browser

    async def close(self) -> None:
        async with self._lock:
            if self._browser:
                await self._browser.close()
                self._browser = None
            if self._playwright:
                await self._playwright.stop()
                self._playwright = None


_pool = _BrowserPool()


async def close_browser() -> None:
    await _pool.close()


async def _find_email_rendered(base: str) -> ScrapeResult:
    """Render just the homepage. `networkidle` is a trap here — many sites keep a
    persistent analytics/websocket connection open and never go idle, burning the
    full timeout on every call; `load` is far faster and sufficient to catch
    JS-rendered contact info. Static scraping already covered the /contact-ish
    paths, so we don't re-render those too — that's what made this slow."""
    browser = await _pool.get()
    if browser is None:
        return ScrapeResult(None, [])

    async with _pool.semaphore:
        page = None
        try:

            async def _render() -> ScrapeResult:
                nonlocal page
                page = await browser.new_page(user_agent=USER_AGENT)
                await page.goto(base, wait_until="load", timeout=BROWSER_NAV_TIMEOUT_MS)
                html = await page.content()
                return ScrapeResult(_best_email(html), detect_site_issues(html, page.url))

            # Playwright's own timeout covers goto(), but content()/new_page() have
            # no timeout of their own — belt-and-braces cap on the whole attempt.
            return await asyncio.wait_for(_render(), timeout=BROWSER_NAV_TIMEOUT_MS / 1000 + 5)
        except Exception:
            return ScrapeResult(None, [])
        finally:
            if page:
                await page.close()


async def find_email(website: str | None, max_pages: int = 3, timeout: float = 6) -> ScrapeResult:
    """Try a fast static fetch first, then a headless-browser render if that finds nothing."""
    base = _normalize_url(website)
    if not base:
        return ScrapeResult(None, [])

    static_result = await _find_email_static(base, max_pages, timeout)
    if static_result.email:
        return static_result

    rendered_result = await _find_email_rendered(base)
    # Prefer whichever pass actually captured site-quality signals — the static
    # pass usually does, even when it found no email; don't let a failed render
    # wipe out a real signal the static fetch already got.
    issues = static_result.site_issues or rendered_result.site_issues
    return ScrapeResult(rendered_result.email, issues)


async def find_emails_bulk(websites: list[str | None], concurrency: int = 8) -> list[ScrapeResult]:
    """Look up emails for many websites in parallel, capped at `concurrency` at a time."""
    semaphore = asyncio.Semaphore(concurrency)

    async def _bounded(website: str | None) -> ScrapeResult:
        async with semaphore:
            return await find_email(website)

    return await asyncio.gather(*(_bounded(w) for w in websites))
