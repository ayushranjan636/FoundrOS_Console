"""Research B2B leads for sales sheets (Serper + LLM)."""

from __future__ import annotations

import json
import re

from app.models import Organization
from app.services.llm import complete
from app.services.org_config import OrgConfig, company_name
from app.services.school_lookup import _serper_search

LEAD_HEADERS = ["Name", "Company", "Email", "Phone", "Role", "City", "Notes", "Source"]

CITY_ALIASES = {
    "bangalore": "Bangalore",
    "bengaluru": "Bangalore",
    "mumbai": "Mumbai",
    "delhi": "Delhi",
    "ncr": "Delhi NCR",
    "gurgaon": "Gurgaon",
    "gurugram": "Gurgaon",
    "hyderabad": "Hyderabad",
    "chennai": "Chennai",
    "pune": "Pune",
    "kolkata": "Kolkata",
    "ahmedabad": "Ahmedabad",
    "jaipur": "Jaipur",
    "noida": "Noida",
}


def parse_city(text: str) -> str:
    lower = text.lower()
    for key, label in CITY_ALIASES.items():
        if key in lower:
            return label
    m = re.search(r"\b(?:in|for|at|near)\s+([A-Za-z][A-Za-z\s]{2,30})", text, re.I)
    if m:
        return m.group(1).strip().title()
    return "India"


def parse_count(text: str, default: int = 10) -> int:
    m = re.search(r"\btop\s+(\d+)\b", text, re.I)
    if m:
        return min(max(int(m.group(1)), 1), 50)
    m = re.search(r"\b(\d+)\s+leads?\b", text, re.I)
    if m:
        return min(max(int(m.group(1)), 1), 50)
    return default


def parse_segment(text: str, org: Organization) -> str:
    lower = text.lower()
    if any(w in lower for w in ("school", "education", "edtech", "principal", "institution")):
        return "schools and education institutions"
    if any(w in lower for w in ("saas", "startup", "tech")):
        return "B2B SaaS startups"
    if org.product:
        return f"prospects for {org.product}"
    if org.what_we_do:
        return org.what_we_do[:120]
    return "B2B sales prospects"


def research_leads(
    cfg: OrgConfig,
    org: Organization,
    *,
    city: str,
    count: int,
    segment: str,
    extra_context: str = "",
) -> list[list[str]]:
    snippets: list[str] = []
    for q in (
        f"{segment} {city} India contact email director",
        f"top {segment} {city} leadership contact",
        f"{segment} {city} partnership outreach",
    ):
        for hit in _serper_search(q, 6):
            snippets.append(
                f"Title: {hit.get('title')}\nSnippet: {hit.get('snippet')}\nURL: {hit.get('link')}"
            )

    cn = company_name(org)
    search_blob = "\n\n".join(snippets) or "No web results — use industry knowledge with low confidence."
    system = f"""You build a sales lead list for {cn}.
Return STRICT JSON only:
{{"leads":[{{"name":"","company":"","email":"","phone":"","role":"","city":"","notes":"","source":""}}]}}

Rules:
- Up to {count} leads in or near {city} for: {segment}
- Prefer real organizations from the search results
- Email/phone only if plausible from context — otherwise leave blank and note "verify"
- notes: why this is a good lead
- source: URL or "research"
- English only — do not invent generic placeholder emails like john@example.com"""

    user = f"Founder request:\n{extra_context[:2000]}\n\nSearch results:\n{search_blob[:12000]}"
    raw, _ = complete(cfg, "openai", system, user, temperature=0.35, model="gpt-4o")
    leads: list[dict] = []
    m = re.search(r"\{[\s\S]*\}", raw)
    if m:
        try:
            data = json.loads(m.group())
            leads = data.get("leads") or []
        except json.JSONDecodeError:
            pass

    rows: list[list[str]] = []
    for lead in leads[:count]:
        rows.append([
            str(lead.get("name") or "").strip(),
            str(lead.get("company") or "").strip(),
            str(lead.get("email") or "").strip(),
            str(lead.get("phone") or "").strip(),
            str(lead.get("role") or "").strip(),
            str(lead.get("city") or city).strip(),
            str(lead.get("notes") or "").strip(),
            str(lead.get("source") or "").strip(),
        ])
    return rows
