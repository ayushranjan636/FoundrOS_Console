"""Canonical company profile for all AI agents — always from Settings, never hardcoded."""

from __future__ import annotations

import re

import httpx

from app.models import Organization

COMPANY_IDENTITY_RULE = (
    "CRITICAL — COMPANY IDENTITY:\n"
    "You work exclusively for the company defined in COMPANY PROFILE below.\n"
    "Use ONLY that profile as source of truth for product name, mission, and messaging.\n"
    "Do NOT mention other companies or products from old chat history unless the founder's "
    "CURRENT message explicitly names a different product as the subject of this task."
)


def _fetch_website_text(url: str, limit: int = 8000) -> str:
    if not url or not url.startswith("http"):
        url = f"https://{url}" if url else ""
    if not url:
        return ""
    try:
        with httpx.Client(timeout=12.0, follow_redirects=True) as client:
            res = client.get(url, headers={"User-Agent": "FoundrOS-CompanyResearch/1.0"})
            if res.status_code >= 400:
                return ""
            text = res.text
            text = re.sub(r"<script[\s\S]*?</script>", " ", text, flags=re.I)
            text = re.sub(r"<style[\s\S]*?</style>", " ", text, flags=re.I)
            text = re.sub(r"<[^>]+>", " ", text)
            text = re.sub(r"\s+", " ", text)
            return text.strip()[:limit]
    except Exception:
        return ""


def company_fields_brief(org: Organization) -> str:
    """Structured brief from Settings fields only."""
    lines = [
        f"Company name: {org.name or 'N/A'}",
        f"Product: {org.product or 'N/A'}",
        f"Tagline: {org.tagline or 'N/A'}",
        f"Website: {org.website or 'N/A'}",
        f"Description: {org.description or ''}",
        f"What we do: {org.what_we_do or ''}",
    ]
    short_pitch = org.short_pitch
    one_liner = org.one_liner
    if short_pitch:
        lines.append(f"Short pitch: {short_pitch}")
    if one_liner:
        lines.append(f"One-liner: {one_liner}")
    return "\n".join(line for line in lines if line.split(": ", 1)[-1].strip())


def company_profile_for_ai(org: Organization, *, max_chars: int = 3500, include_rule: bool = True) -> str:
    """Full profile block injected into every agent prompt."""
    parts: list[str] = []
    if include_rule:
        parts.append(COMPANY_IDENTITY_RULE)
    parts.append("COMPANY PROFILE (from Settings):")
    parts.append(company_fields_brief(org))
    if org.company_context:
        parts.append("\nRESEARCH BRIEF (auto-generated from profile + website):")
        parts.append(org.company_context.strip()[: max_chars - 500])
    text = "\n".join(parts)
    return text[:max_chars]


def website_snippet_for_research(org: Organization) -> str:
    if not org.website:
        return ""
    return _fetch_website_text(org.website.strip())
