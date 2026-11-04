"""Cheap, real signals of an outdated website — read off the same HTML the
email scraper already fetches, no extra requests. The point isn't a full
audit; it's giving templates something specific and true to say instead of
a generic pitch ("your site isn't mobile-friendly" converts better than
"I noticed your online presence").
"""
import re
from datetime import datetime, timezone

_VIEWPORT_RE = re.compile(r"""<meta[^>]+name=["']viewport["']""", re.IGNORECASE)
_COPYRIGHT_YEAR_RE = re.compile(r"(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–—]\s*)?(\d{4})", re.IGNORECASE)

STALE_COPYRIGHT_YEARS = 3

ISSUE_PHRASES: dict[str, str] = {
    # Platform signals first — checked/prepended first below too, so they win
    # _site_issue_phrase()'s "use the first code" pick when several are present.
    # These are the strongest personalization angle (a real, specific reason a
    # site is worth rebuilding), so they should be what the template mentions
    # if one applies.
    "platform_wordpress": "your site is built on WordPress, which can get slow and hard to customize as a business grows",
    "platform_wix": "your site is built on Wix's drag-and-drop builder, which has real limits once a business outgrows a template",
    "platform_squarespace": "your site is built on Squarespace's template builder, which can be limiting for anything custom",
    "platform_godaddy": "your site is built on GoDaddy's website builder, which is fairly limited for a growing business",
    "platform_weebly": "your site is built on Weebly, an older drag-and-drop site builder",
    "no_https": "your site isn't using a secure HTTPS connection",
    "not_mobile_friendly": "your site isn't optimized for mobile visitors",
    "outdated_copyright": "your site's copyright notice looks like it hasn't been updated in a while",
}

# (issue code, substrings that identify it) — checked in order, first match wins.
# Substrings are matched against lowercased HTML.
_PLATFORM_SIGNATURES: list[tuple[str, list[str]]] = [
    ("platform_wordpress", ["wp-content", "wp-includes", "/wp-json/", 'content="wordpress']),
    ("platform_wix", ["wixstatic.com", "_wixcidx", "wix.com/website"]),
    ("platform_squarespace", ["squarespace.com", "static1.squarespace.com", "squarespace-cdn.com"]),
    ("platform_godaddy", ["godaddysites.com", "gdwebsitebuilder", "godaddy website builder"]),
    ("platform_weebly", ["weebly.com", "weeblycloud.com"]),
]


def detect_platform(html: str) -> str | None:
    """Best-effort guess at what the site is built on, from the same HTML
    detect_site_issues already has — no extra request. Only recognizes a
    handful of common DIY builders; anything else (a custom/modern stack,
    or a builder not in the list) returns None rather than guessing wrong."""
    lower = html.lower()
    for code, needles in _PLATFORM_SIGNATURES:
        if any(needle in lower for needle in needles):
            return code
    return None


def detect_site_issues(html: str, final_url: str) -> list[str]:
    issues = []

    platform_code = detect_platform(html)
    if platform_code:
        issues.append(platform_code)

    if final_url.startswith("http://"):
        issues.append("no_https")

    if not _VIEWPORT_RE.search(html):
        issues.append("not_mobile_friendly")

    years = [int(y) for y in _COPYRIGHT_YEAR_RE.findall(html)]
    if years:
        current_year = datetime.now(timezone.utc).year
        most_recent = max(y for y in years if y <= current_year + 1) if any(y <= current_year + 1 for y in years) else None
        if most_recent and current_year - most_recent >= STALE_COPYRIGHT_YEARS:
            issues.append("outdated_copyright")

    return issues
