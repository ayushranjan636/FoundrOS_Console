"""Morning briefing — push + Office widget content."""

from __future__ import annotations

from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.models import ActivityLog, AgentJob, Organization, Task
from app.services.llm import complete
from app.services.notifications import push_notification
from app.services.org_config import OrgConfig, list_employees


def build_briefing(db: Session, org: Organization, cfg: OrgConfig) -> dict:
    since = datetime.utcnow() - timedelta(hours=14)
    open_tasks = db.query(Task).filter(Task.org_id == org.id, Task.status != "done").count()
    done_overnight = (
        db.query(Task)
        .filter(Task.org_id == org.id, Task.status == "done", Task.created_at >= since)
        .count()
    )
    recent_done = (
        db.query(Task)
        .filter(Task.org_id == org.id, Task.status.in_(("done", "review")), Task.created_at >= since)
        .order_by(Task.created_at.desc())
        .limit(8)
        .all()
    )
    agent_done = (
        db.query(AgentJob)
        .filter(AgentJob.org_id == org.id, AgentJob.status == "done", AgentJob.completed_at >= since)
        .all()
    )
    activity = (
        db.query(ActivityLog)
        .filter(ActivityLog.org_id == org.id, ActivityLog.created_at >= since)
        .order_by(ActivityLog.id.desc())
        .limit(10)
        .all()
    )

    agent_lines = []
    for j in agent_done[:6]:
        agent_lines.append(f"- {j.assignee_id}: finished {j.job_type.replace('_', ' ')}")

    task_lines = [f"- {t.title} ({t.status})" for t in recent_done[:5]]
    act_lines = [f"- {a.actor}: {a.content[:80]}" for a in reversed(activity[:5])]

    manager = next((e for e in list_employees(db, org.id) if e.is_manager), None)
    text = ""
    if cfg.ai_ready() and manager:
        try:
            system = (
                f"You are {manager.name}, Chief of Staff at {org.name}. "
                "Write a crisp morning briefing in 4-6 bullets: open tasks, what agents finished overnight, "
                "and top priority for today. English, founder-friendly."
            )
            user = (
                f"Open tasks: {open_tasks}. Completed overnight: {done_overnight}.\n"
                f"Agent work:\n" + "\n".join(agent_lines or ["- None yet"]) + "\n"
                f"Recent tasks:\n" + "\n".join(task_lines or ["- None"]) + "\n"
                f"Activity:\n" + "\n".join(act_lines or ["- Quiet night"])
            )
            text, _ = complete(cfg, manager.provider, system, user, model=cfg.model_for_employee(manager))
        except RuntimeError:
            text = ""
    if not text:
        text = (
            f"Good morning. {open_tasks} open task{'s' if open_tasks != 1 else ''}. "
            f"{done_overnight} completed overnight."
        )
        if agent_lines:
            text += " " + agent_lines[0].replace("- ", "")

    return {
        "briefing": text.strip(),
        "stats": {
            "openTasks": open_tasks,
            "doneOvernight": done_overnight,
            "agentJobsDone": len(agent_done),
        },
        "agentWork": agent_lines,
        "recentTasks": task_lines,
    }


def tick_morning_briefings():
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        now = datetime.utcnow()
        # ~8:30 AM IST = 03:00 UTC
        if now.hour != 3 or now.minute > 5:
            return
        for org in db.query(Organization).filter(Organization.onboarding_done == True).all():  # noqa: E712
            cfg = OrgConfig(db, org)
            if not cfg.ai_ready():
                continue
            data = build_briefing(db, org, cfg)
            push_notification(
                db,
                org.id,
                "briefing",
                f"Morning briefing — {org.name}",
                data["briefing"][:500],
                href="/",
            )
    except Exception:
        import logging
        logging.getLogger("foundros.briefing").exception("morning briefing tick failed")
    finally:
        db.close()
