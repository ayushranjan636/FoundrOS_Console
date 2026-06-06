"""Background jobs: standup reminders, proactive company ideas."""

from __future__ import annotations

import json
import logging
from datetime import datetime

from apscheduler.schedulers.background import BackgroundScheduler

from app.database import SessionLocal
from app.models import Organization, ProactiveInsight, uid
from app.services.llm import complete
from app.services.meetings import run_autonomous_standup, schedule_standup_session
from app.services.notifications import push_notification
from app.services.org_config import OrgConfig, list_employees
from app.services.tools import log_activity

log = logging.getLogger("FoundrOS.scheduler")
scheduler = BackgroundScheduler()


def _parse_hhmm(value: str) -> tuple[int, int]:
    try:
        h, m = value.split(":")
        return int(h), int(m)
    except (ValueError, AttributeError):
        return 20, 0


def tick_standup_reminders():
    db = SessionLocal()
    try:
        now = datetime.utcnow()
        for org in db.query(Organization).filter(Organization.onboarding_done == True, Organization.standup_enabled == True).all():  # noqa: E712
            h, m = _parse_hhmm(org.standup_time or "20:00")
            if now.hour != h or now.minute != m:
                continue
            session = schedule_standup_session(db, org)
            push_notification(
                db,
                org.id,
                "standup",
                "Standup starting — you're offline",
                "Can we start without you? Approve in notifications to let the AI team run standup and send you minutes.",
                href="/meeting",
                requires_action=True,
                action_type="standup_start",
                action_payload={"sessionId": session.id, "orgId": org.id},
            )
    except Exception as e:
        log.exception("standup tick failed: %s", e)
    finally:
        db.close()


def tick_autopilot_standup():
    db = SessionLocal()
    try:
        from app.models import MeetingSession, Notification

        pending = (
            db.query(MeetingSession)
            .filter(MeetingSession.status == "scheduled", MeetingSession.user_joined == False)  # noqa: E712
            .all()
        )
        for session in pending:
            org = db.get(Organization, session.org_id)
            if not org or not org.autopilot_standup:
                continue
            if not session.scheduled_at or (datetime.utcnow() - session.scheduled_at).total_seconds() < 180:
                continue
            cfg = OrgConfig(db, org)
            if not cfg.ai_ready():
                continue
            log.info("Autopilot standup org=%s session=%s", org.id, session.id)
            run_autonomous_standup(db, org, cfg, session)
    except Exception as e:
        log.exception("autopilot standup failed: %s", e)
    finally:
        db.close()


def tick_proactive_ideas():
    db = SessionLocal()
    try:
        for org in db.query(Organization).filter(Organization.onboarding_done == True, Organization.proactive_ideas_enabled == True).all():  # noqa: E712
            cfg = OrgConfig(db, org)
            if not cfg.ai_ready():
                continue
            emps = list_employees(db, org.id)
            manager = next((e for e in emps if e.is_manager), None)
            if not manager:
                continue
            ctx = org.company_context or org.description or org.what_we_do or org.name
            system = (
                f"You are the AI leadership team at {org.name}. Proactively suggest 2-3 concrete ideas "
                "(growth, product, ops, fundraising) based on company context. Format: title + 2 sentences each."
            )
            try:
                body, _ = complete(cfg, manager.provider, system, ctx, temperature=0.7, model=cfg.model_for_employee(manager))
            except RuntimeError:
                continue
            db.add(ProactiveInsight(id=uid(), org_id=org.id, title="Team ideas for you", body=body.strip()))
            db.commit()
            push_notification(db, org.id, "idea", "New ideas from your AI team", body[:400], href="/")
            log_activity(db, org.id, "system", manager.name, "Shared proactive company ideas", org.name)
    except Exception as e:
        log.exception("proactive ideas failed: %s", e)
    finally:
        db.close()


def start_scheduler():
    if scheduler.running:
        return
    scheduler.add_job(tick_standup_reminders, "cron", minute="*", id="standup_reminder")
    scheduler.add_job(tick_autopilot_standup, "interval", minutes=1, id="autopilot_standup")
    scheduler.add_job(tick_proactive_ideas, "cron", hour=9, minute=0, id="proactive_ideas")
    from app.services.work_queue import tick_agent_jobs

    scheduler.add_job(tick_agent_jobs, "interval", seconds=15, id="agent_jobs")
    from app.services.morning_briefing import tick_morning_briefings

    scheduler.add_job(tick_morning_briefings, "cron", minute="0", id="morning_briefing")
    scheduler.start()
    log.info("Scheduler started")


def stop_scheduler():
    if scheduler.running:
        scheduler.shutdown(wait=False)
