"""Deterministic Google Sheets lead list for @veer."""

from __future__ import annotations

import re

from sqlalchemy.orm import Session

from app.models import Organization
from app.services.google_oauth import google_status
from app.services.leads_research import LEAD_HEADERS, parse_city, parse_count, parse_segment, research_leads
from app.services.org_config import OrgConfig
from app.services.tools import run_tool

LEADS_INTENT = re.compile(
    r"\b("
    r"leads?|prospects?|lead\s+list|sales\s+list|pipeline|"
    r"find\s+(?:top\s+)?\d+|top\s+\d+\s+leads?"
    r")\b",
    re.I,
)


def _wants_leads_sheet(user_text: str) -> bool:
    return bool(LEADS_INTENT.search(user_text))


def try_veer_leads(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
    thread: str,
) -> str | None:
    if not _wants_leads_sheet(user_text):
        return None

    gs = google_status(db, org.id)
    if not gs.get("connected"):
        return (
            "I need Google Sheets access to build a lead list. "
            "Go to Settings → Integrations → Connect Google Account, then ask me again."
        )

    city = parse_city(user_text) or parse_city(thread)
    count = parse_count(user_text) or parse_count(thread)
    segment = parse_segment(user_text + " " + thread, org)

    return run_tool(
        db,
        org,
        cfg,
        "Veer",
        "create_leads_sheet",
        {
            "city": city,
            "count": count,
            "segment": segment,
            "brief": user_text,
            "created_by": user_name,
        },
        ai_employee_id="veer",
    )
