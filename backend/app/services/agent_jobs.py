"""Background agent work — ack immediately, finish async, notify when done."""

from __future__ import annotations

import logging

from app.database import SessionLocal
from app.models import Organization
from app.services.community import recent_context, save_message
from app.services.leads_research import parse_city, parse_count
from app.services.notifications import push_notification
from app.services.org_config import OrgConfig, get_employee
from app.services.tara_strategy import STRATEGY_INTENT, _strategy_title, try_tara_strategy
from app.services.tools import log_activity, run_tool
from app.services.veer_leads import LEADS_INTENT

log = logging.getLogger(__name__)


def wants_async_veer(text: str) -> bool:
    return bool(LEADS_INTENT.search(text))


def wants_async_tara(text: str) -> bool:
    return bool(STRATEGY_INTENT.search(text))


def veer_ack(user_name: str, user_text: str) -> str:
    city = parse_city(user_text)
    count = parse_count(user_text)
    return (
        f"On it, {user_name}! I'm researching top {count} school leads in {city} — "
        "this usually takes 1–2 minutes. I'll post the Google Sheet here when it's ready. "
        "Feel free to tag me or anyone else with more work meanwhile."
    )


def tara_ack(user_name: str, user_text: str, org: Organization) -> str:
    title = _strategy_title(user_text, org)
    return (
        f"Got it, {user_name}! I'm drafting \"{title}\" — "
        "planning, writing, and creating your Google Doc now (about 1–2 min). "
        "I'll message you here when it's ready for review. You can keep assigning other work."
    )


def _run_veer_leads(org_id: str, user_name: str, user_text: str) -> None:
    db = SessionLocal()
    try:
        org = db.get(Organization, org_id)
        if not org:
            return
        cfg = OrgConfig(db, org)
        emp = get_employee(db, org_id, "veer")
        if not emp:
            return
        from app.services.leads_research import parse_segment

        city = parse_city(user_text)
        count = parse_count(user_text)
        segment = parse_segment(user_text, org)
        result = run_tool(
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
        save_message(
            db,
            org_id,
            "ai",
            "veer",
            "Veer",
            f"Done, {user_name}! Here's your lead list:\n\n{result}",
            author_avatar=emp.avatar,
        )
        push_notification(
            db,
            org_id,
            "work_done",
            f"Veer: leads sheet ready ({city})",
            result[:400],
            href="/community",
        )
        log_activity(db, org_id, "community", "Veer", result[:200], user_name)
    except Exception as exc:
        log.exception("Veer leads job failed")
        db.close()
        db2 = SessionLocal()
        try:
            _post_job_error(db2, org_id, "veer", "Veer", user_name, str(exc))
        finally:
            db2.close()
        return
    finally:
        db.close()


def _run_tara_strategy(org_id: str, user_name: str, user_text: str) -> None:
    db = SessionLocal()
    try:
        org = db.get(Organization, org_id)
        if not org:
            return
        cfg = OrgConfig(db, org)
        emp = get_employee(db, org_id, "tara")
        if not emp:
            return
        prior = recent_context(db, org_id)
        result = try_tara_strategy(db, org, cfg, user_name, user_text, prior)
        if not result:
            result = "I couldn't finish the strategy — please try again with more detail."
        save_message(
            db,
            org_id,
            "ai",
            "tara",
            "Tara",
            f"Hey {user_name} — I'm done! Please review:\n\n{result}",
            author_avatar=emp.avatar,
        )
        push_notification(
            db,
            org_id,
            "work_done",
            "Tara: marketing strategy ready",
            result[:400],
            href="/drafts",
        )
        log_activity(db, org_id, "community", "Tara", result[:200], user_name)
    except Exception as exc:
        log.exception("Tara strategy job failed")
        db.close()
        db2 = SessionLocal()
        try:
            _post_job_error(db2, org_id, "tara", "Tara", user_name, str(exc))
        finally:
            db2.close()
        return
    finally:
        db.close()


def _post_job_error(db, org_id: str, template_id: str, name: str, user_name: str, err: str) -> None:
    try:
        emp = get_employee(db, org_id, template_id)
        save_message(
            db,
            org_id,
            "ai",
            template_id,
            name,
            f"Sorry {user_name}, I hit an issue: {err[:300]}. Check Settings → Integrations and try again.",
            author_avatar=emp.avatar if emp else None,
        )
        push_notification(db, org_id, "error", f"{name} task failed", err[:200], href="/community")
    except Exception:
        log.exception("Failed to post job error message")
