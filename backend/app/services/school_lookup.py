"""Find school / institution contact details for outreach."""

from __future__ import annotations

import json
import re
from urllib.parse import urlparse

import httpx

from app.config import settings
from app.models import Organization
from app.services.llm import complete
from app.services.org_config import OrgConfig

EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")


def _serper_search(query: str, num: int = 6) -> list[dict]:
    if not settings.serper_api_key:
        return []
    try:
        with httpx.Client(timeout=20.0) as client:
            res = client.post(
                "https://google.serper.dev/search",
                json={"q": query, "num": num, "gl": "in"},
                headers={"X-API-KEY": settings.serper_api_key, "Content-Type": "application/json"},
            )
            res.raise_for_status()
            data = res.json()
        return data.get("organic") or []
    except Exception:
        return []


def _fetch_page_text(url: str, limit: int = 12000) -> str:
    try:
        with httpx.Client(timeout=12.0, follow_redirects=True) as client:
            res = client.get(url, headers={"User-Agent": "FoundrOS-Outreach/1.0"})
            if res.status_code >= 400:
                return ""
            text = res.text
            text = re.sub(r"<script[\s\S]*?</script>", " ", text, flags=re.I)
            text = re.sub(r"<style[\s\S]*?</style>", " ", text, flags=re.I)
            text = re.sub(r"<[^>]+>", " ", text)
            text = re.sub(r"\s+", " ", text)
            return text[:limit]
    except Exception:
        return ""


def _extract_emails(text: str) -> list[str]:
    found = EMAIL_RE.findall(text or "")
    skip = {"example.com", "email.com", "domain.com", "sentry.io", "wixpress.com"}
    clean: list[str] = []
    for e in found:
        dom = e.split("@")[-1].lower()
        if any(s in dom for s in skip):
            continue
        if e.lower() not in {x.lower() for x in clean}:
            clean.append(e)
    return clean


def _llm_extract_contact(cfg: OrgConfig, school_name: str, context: str) -> dict:
    system = """You extract official school contact info from search snippets.
Return STRICT JSON only:
{"school":"","contact_name":"","role":"","email":"","phone":"","website":"","confidence":"high|medium|low"}
Prefer official school domains (e.g. dps*.edu.in, schoolname.ac.in). Never invent emails — use empty string if unsure."""
    user = f"School: {school_name}\n\nSearch results and page text:\n{context[:8000]}"
    try:
        text, _ = complete(cfg, "openai", system, user, temperature=0.2)
        m = re.search(r"\{[\s\S]*\}", text)
        if m:
            return json.loads(m.group())
    except Exception:
        pass
    return {"school": school_name, "email": "", "confidence": "low"}


def lookup_school_contact(
    school_name: str,
    org: Organization,
    cfg: OrgConfig,
) -> dict:
    """Return contact dict with email, phone, website, contact_name, confidence."""
    school_name = (school_name or "").strip()
    if not school_name:
        return {"school": "", "email": "", "confidence": "low", "error": "No school name"}

    snippets: list[str] = []
    urls: list[str] = []
    for q in (
        f"{school_name} school principal email contact India",
        f"{school_name} official website contact email",
    ):
        for hit in _serper_search(q):
            snippet = hit.get("snippet") or ""
            link = hit.get("link") or ""
            title = hit.get("title") or ""
            snippets.append(f"{title}\n{snippet}\n{link}")
            if link and link.startswith("http"):
                urls.append(link)

    page_texts: list[str] = []
    seen_hosts: set[str] = set()
    for url in urls[:4]:
        host = urlparse(url).netloc.lower()
        if host in seen_hosts:
            continue
        seen_hosts.add(host)
        page_texts.append(_fetch_page_text(url))

    blob = "\n\n".join(snippets + page_texts)
    emails = _extract_emails(blob)

    parsed = _llm_extract_contact(cfg, school_name, blob or f"School name only: {school_name}")
    email = (parsed.get("email") or "").strip().lower()

    if not email and emails:
        # Prefer info@ / principal@ / admin@ on school-looking domains
        ranked = sorted(
            emails,
            key=lambda e: (
                0 if any(x in e for x in ("principal", "info", "admin", "contact")) else 1,
                -len(e.split("@")[-1]),
            ),
        )
        email = ranked[0].lower()
        parsed["email"] = email
        if parsed.get("confidence") == "low":
            parsed["confidence"] = "medium"

    if email and email not in emails and emails:
        parsed["confidence"] = "medium"

    parsed.setdefault("school", school_name)
    parsed["candidates"] = emails[:5]
    return parsed
