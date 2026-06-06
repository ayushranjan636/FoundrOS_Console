"""Meeting sessions, minutes, autonomous standup, task distribution."""

from __future__ import annotations

import json
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import MeetingLine, MeetingSession, Organization, Task, uid
from app.services.llm import complete
from app.services.notifications import push_notification
from app.services.org_config import OrgConfig, get_employee, list_employees
from app.services.tools import log_activity
from app.services.webhooks import dispatch_webhook


def resolve_assignee_id(db: Session, org_id: str, template_id: str | None) -> str | None:
    if not template_id:
        return None
    emp = get_employee(db, org_id, template_id)
    return emp.id if emp else None


def create_tasks_from_actions(
    db: Session,
    org_id: str,
    actions: list[dict],
    *,
    created_by: str = "Meeting",
    genuine_only: bool = False,
) -> list[dict]:
    """Create tasks from meeting action items. Skips vague items when genuine_only."""
    created = []
    for action in actions:
        if action.get("type") != "task" or not action.get("title"):
            continue
        title = str(action["title"]).strip()
        desc = (action.get("description") or "").strip()
        if genuine_only and len(title) < 8 and not desc:
            continue
        emp_id = resolve_assignee_id(db, org_id, action.get("assigneeId"))
        t = Task(
            org_id=org_id,
            title=title[:512],
            description=desc[:2000] or None,
            priority=action.get("priority", "medium"),
            assignee_type="ai",
            ai_employee_id=emp_id,
            status="todo",
            kpi_tag="meeting",
            created_by=created_by[:128],
        )
        db.add(t)
        db.flush()
        created.append({
            "id": t.id,
            "title": t.title,
            "description": desc,
            "assigneeId": action.get("assigneeId"),
        })
    if created:
        db.commit()
        from app.services.work_queue import enqueue_task_work

        for item in created:
            enqueue_task_work(
                db,
                org_id,
                item["id"],
                item.get("assigneeId"),
                item["title"],
                item.get("description"),
                created_by,
            )
        dispatch_webhook(db, org_id, "task", {"tasks": created})
    return created


def generate_minutes(db: Session, org: Organization, cfg: OrgConfig, session: MeetingSession) -> str:
    lines = (
        db.query(MeetingLine)
        .filter(MeetingLine.meeting_id == session.id)
        .order_by(MeetingLine.id.asc())
        .all()
    )
    transcript = "\n".join(f"{l.speaker_name}: {l.content}" for l in lines)
    if not transcript.strip():
        return "No discussion recorded."
    manager = next((e for e in list_employees(db, org.id) if e.is_manager), None)
    provider = manager.provider if manager else "openai"
    model = cfg.model_for_employee(manager) if manager else cfg.model_for(provider)
    system = (
        f"You are {manager.name if manager else 'Chief of Staff'} at {org.name}. "
        "Write concise meeting minutes in English: Summary, Key decisions, Action items (with owners), "
        "and Next steps. Use bullet points."
    )
    try:
        text, _ = complete(cfg, provider, system, f"Meeting: {session.title}\n\nTranscript:\n{transcript}", temperature=0.3, model=model)
        return text.strip()
    except RuntimeError:
        return f"Standup completed.\n\n{transcript[:2000]}"


def end_meeting_session(db: Session, org: Organization, cfg: OrgConfig, session: MeetingSession, actions: list[dict] | None = None) -> dict:
    session.status = "completed"
    session.ended_at = datetime.utcnow()
    session.minutes = generate_minutes(db, org, cfg, session)
    tasks = create_tasks_from_actions(db, org.id, actions or [])
    db.commit()
    log_activity(db, org.id, "meeting", "AI Team", f"Meeting ended: {session.title}", session.minutes[:200])
    push_notification(
        db,
        org.id,
        "meeting",
        f"Minutes: {session.title}",
        session.minutes[:500],
        href="/meeting",
    )
    dispatch_webhook(db, org.id, "standup" if session.autopilot else "meeting", {"sessionId": session.id, "title": session.title, "tasks": len(tasks)})
    return {"minutes": session.minutes, "tasksCreated": tasks}


def add_line(db: Session, org_id: str, meeting_id: str, speaker_id: str, speaker_name: str, content: str):
    db.add(
        MeetingLine(
            org_id=org_id,
            meeting_id=meeting_id,
            speaker_id=speaker_id,
            speaker_name=speaker_name,
            content=content,
        )
    )
    db.commit()


def run_autonomous_standup(db: Session, org: Organization, cfg: OrgConfig, session: MeetingSession) -> dict:
    from app.services.agents import run_meeting

    emps = list_employees(db, org.id)
    pids = json.loads(session.participant_ids_json or "[]")
    if pids:
        emps = [e for e in emps if e.template_id in pids] or emps
    session.status = "in_progress"
    session.started_at = datetime.utcnow()
    session.autopilot = True
    db.commit()

    manager = next((e for e in emps if e.is_manager), emps[0] if emps else None)
    if not manager:
        return {"error": "No team configured"}

    kickoff = (
        f"Founder is offline. Run today's standup for {org.name}. "
        "Each teammate shares: yesterday, today, blockers. Manager closes with action items."
    )
    add_line(db, org.id, session.id, "system", "FoundrOS", kickoff)

    result = run_meeting(db, org, cfg, kickoff, [e.template_id for e in emps])
    all_actions = list(result.get("actions") or [])

    for u in result.get("conversation", []):
        emp = get_employee(db, org.id, u["id"])
        if emp:
            add_line(db, org.id, session.id, emp.template_id, emp.name, u["text"])

    follow_up = run_meeting(
        db,
        org,
        cfg,
        "Continue standup. Teammates discuss blockers and agree on who owns what. Manager summarizes.",
        [e.template_id for e in emps],
    )
    for u in follow_up.get("conversation", []):
        emp = get_employee(db, org.id, u["id"])
        if emp:
            add_line(db, org.id, session.id, emp.template_id, emp.name, u["text"])
    all_actions.extend(follow_up.get("actions") or [])

    summary = end_meeting_session(db, org, cfg, session, all_actions)
    log_activity(db, org.id, "meeting", manager.name, f"Autonomous standup completed ({len(all_actions)} actions)", org.name)
    return {"sessionId": session.id, "conversation": result.get("conversation", []), **summary}


def schedule_standup_session(db: Session, org: Organization) -> MeetingSession:
    emps = list_employees(db, org.id)
    session = MeetingSession(
        id=uid(),
        org_id=org.id,
        title=f"Daily standup — {datetime.utcnow().strftime('%b %d')}",
        status="scheduled",
        scheduled_at=datetime.utcnow(),
        participant_ids_json=json.dumps([e.template_id for e in emps]),
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session
