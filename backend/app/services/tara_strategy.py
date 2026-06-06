"""Deterministic Google Docs marketing strategy for @tara."""

from __future__ import annotations

import re

from sqlalchemy.orm import Session

from app.models import Organization
from app.services.company_profile import company_profile_for_ai
from app.services.google_oauth import google_status
from app.services.llm import complete
from app.services.org_config import OrgConfig, company_name
from app.services.tools import run_tool

STRATEGY_INTENT = re.compile(
    r"\b("
    r"marketing\s+strateg(?:y|ies)|market\s+strateg(?:y|ies)|"
    r"marketing\s+plan|growth\s+strateg(?:y|ies)|"
    r"go-to-market|gtm\s+plan|campaign\s+strateg(?:y|ies)|"
    r"brand\s+strateg(?:y|ies)"
    r")\b",
    re.I,
)


def _wants_strategy_doc(user_text: str) -> bool:
    return bool(STRATEGY_INTENT.search(user_text))


def _strategy_title(user_text: str, org: Organization) -> str:
    cn = company_name(org)
    m = re.search(r"(?:for|about|on)\s+(.{5,60})", user_text, re.I)
    topic = m.group(1).strip().rstrip(".") if m else "Marketing Strategy"
    return f"{cn} — {topic[:80]}"


def try_tara_strategy(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
    thread: str,
    *,
    linked_task_id: str | None = None,
) -> str | None:
    if not _wants_strategy_doc(user_text) and not linked_task_id:
        return None

    gs = google_status(db, org.id)
    if not gs.get("connected"):
        return (
            "I need Google Docs access to write your strategy. "
            "Go to Settings → Integrations → Connect Google Account, then ask me again."
        )

    cn = company_name(org)
    company = company_profile_for_ai(org, max_chars=2800)
    title = _strategy_title(user_text, org)

    system = f"""You are Tara, Marketing Strategist at {cn}.
Write a complete marketing strategy document in plain text (no markdown headings with #).
Structure:
1. Executive Summary
2. Target Audience & ICP
3. Positioning & Messaging
4. Channels & Tactics (with priorities)
5. 90-Day Action Plan
6. KPIs & Success Metrics
7. Budget Considerations (high level)

Be specific to the company context. English only. 800-1200 words."""

    user = f"""{company}

Founder request:
{user_text}

Write the full strategy document."""

    body, _ = complete(cfg, "openai", system, user, temperature=0.55, model="gpt-4o")
    body = body.strip()
    if not body:
        return "I couldn't generate the strategy — please try again with more context."

    return run_tool(
        db,
        org,
        cfg,
        "Tara",
        "create_marketing_doc",
        {
            "title": title,
            "body": body,
            "brief": user_text,
            "created_by": user_name,
        },
        ai_employee_id="tara",
        linked_task_id=linked_task_id,
    )
