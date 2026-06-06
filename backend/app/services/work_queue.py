"""Persistent agent work queue — agents stay on task until done."""

from __future__ import annotations

import json
import logging
import re
import threading
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import AgentJob, Draft, Organization, Task, uid
from app.services.company_profile import company_profile_for_ai
from app.services.leads_research import parse_city, parse_count, parse_segment
from app.services.llm import complete
from app.services.notifications import push_notification
from app.services.org_config import OrgConfig, company_name, get_employee, list_employees
from app.services.task_tracker import record_task
from app.services.tara_strategy import STRATEGY_INTENT, _strategy_title, try_tara_strategy
from app.services.tools import log_activity, run_tool
from app.services.veer_leads import LEADS_INTENT

log = logging.getLogger(__name__)

POST_INTENT = re.compile(
    r"\b(create|draft|write|make|prepare)\s+(a\s+)?(post|caption|announcement|content)\b|"
    r"\bpost\s+(on|about|for)\b|"
    r"\blaunch(ing)?\s+(event|post|announcement)\b",
    re.I,
)
SHEET_INTENT = re.compile(
    r"\b(google sheet|spreadsheet|excel|tracker|lead list|prospect list|crm|data sheet|sheet)\b",
    re.I,
)
DOC_INTENT = re.compile(
    r"\b(google doc|document|brief|proposal|write.?up|report|one.?pager|playbook|memo)\b",
    re.I,
)
JOB_ASSIGNEE = {
    "leads_sheet": "veer",
    "marketing_doc": "tara",
    "social_post": "riya",
}
DRAFT_ID_RE = re.compile(r"draft #(\d+)", re.I)


def _meta(job: AgentJob) -> dict:
    try:
        return json.loads(job.meta_json or "{}")
    except json.JSONDecodeError:
        return {}


def _save_meta(db: Session, job: AgentJob, meta: dict) -> None:
    job.meta_json = json.dumps(meta)
    db.commit()


def enqueue_job(
    db: Session,
    org_id: str,
    *,
    job_type: str,
    assignee_id: str,
    created_by: str,
    request_text: str,
    meta: dict | None = None,
) -> AgentJob:
    job = AgentJob(
        id=uid(),
        org_id=org_id,
        job_type=job_type,
        assignee_id=assignee_id,
        status="queued",
        created_by=created_by,
        request_text=request_text,
        meta_json=json.dumps(meta or {}),
    )
    db.add(job)
    db.commit()
    db.refresh(job)
    return job


def active_jobs(db: Session, org_id: str) -> list[AgentJob]:
    return (
        db.query(AgentJob)
        .filter(
            AgentJob.org_id == org_id,
            AgentJob.status.in_(("queued", "running", "waiting")),
        )
        .order_by(AgentJob.created_at.asc())
        .all()
    )


def active_assignee_ids(db: Session, org_id: str) -> list[str]:
    return list({j.assignee_id for j in active_jobs(db, org_id)})


def _task_has_active_job(db: Session, org_id: str, task_id: str) -> bool:
    for job in active_jobs(db, org_id):
        if _meta(job).get("task_id") == task_id:
            return True
    return False


def _assignee_has_active_job(db: Session, org_id: str, assignee_id: str, job_type: str) -> bool:
    return (
        db.query(AgentJob)
        .filter(
            AgentJob.org_id == org_id,
            AgentJob.assignee_id == assignee_id,
            AgentJob.job_type == job_type,
            AgentJob.status.in_(("queued", "running", "waiting")),
        )
        .first()
        is not None
    )


def classify_task_job(
    title: str,
    description: str | None,
    template_id: str | None,
    org: Organization | None = None,
) -> tuple[str, dict]:
    """Map a meeting task to the best background job type."""
    text = f"{title}\n{description or ''}"
    lower = text.lower()
    tid = (template_id or "").lower()

    wants_sheet = bool(LEADS_INTENT.search(text) or SHEET_INTENT.search(text))
    wants_doc = bool(STRATEGY_INTENT.search(text) or DOC_INTENT.search(text))

    if wants_sheet or tid == "veer":
        return "leads_sheet", {
            "city": parse_city(text),
            "count": parse_count(text),
            "segment": parse_segment(text, org) if org else "B2B sales prospects",
            "deliverable": "google_sheet",
        }

    if wants_doc or tid == "tara":
        return "marketing_doc", {
            "title": _strategy_title(text, org) if org else title[:80],
            "deliverable": "google_doc",
        }

    if tid == "riya" or POST_INTENT.search(text):
        platform = "LinkedIn"
        if "instagram" in lower:
            platform = "Instagram"
        elif "twitter" in lower or " x " in f" {lower} ":
            platform = "X"
        return "social_post", {
            "platform": platform,
            "wants_tara_guidance": True,
            "notify_manager": True,
            "collaborators": ["tara", "maya"],
        }

    return "meeting_task", {}


def _finish_job_task(
    db: Session,
    job: AgentJob,
    *,
    status: str,
    result: str,
    done_by: str,
    assignee_template_id: str,
    title: str | None = None,
    kpi_tag: str | None = None,
    description: str | None = None,
) -> None:
    """Update the linked meeting task, or create a tracker row if none."""
    meta = _meta(job)
    task_id = meta.get("task_id")
    if task_id:
        task = db.query(Task).filter(Task.id == task_id, Task.org_id == job.org_id).first()
        if task:
            task.status = status
            task.result = (result or "")[:4000] or None
            task.done_by = done_by[:128]
            db.commit()
            return
    record_task(
        db,
        job.org_id,
        title=title or job.request_text[:80],
        description=description,
        result=result,
        status=status,
        kpi_tag=kpi_tag or "community",
        created_by=job.created_by,
        done_by=done_by,
        assignee_template_id=assignee_template_id,
    )


def enqueue_task_work(
    db: Session,
    org_id: str,
    task_id: str,
    template_id: str | None,
    title: str,
    description: str | None,
    created_by: str,
) -> AgentJob | None:
    """Queue background work for a task — agents keep working after the meeting ends."""
    if _task_has_active_job(db, org_id, task_id):
        return None

    org = db.get(Organization, org_id)
    job_type, extra = classify_task_job(title, description, template_id, org)
    assignee = (template_id or "").lower()
    specialist = JOB_ASSIGNEE.get(job_type)
    if specialist and get_employee(db, org_id, specialist):
        assignee = specialist
    elif not assignee or not get_employee(db, org_id, assignee):
        emps = list_employees(db, org_id)
        manager = next((e for e in emps if e.is_manager), emps[0] if emps else None)
        assignee = manager.template_id if manager else "maitri"

    request_text = title if not description else f"{title}\n\n{description}"
    meta = {"task_id": task_id, "from_meeting": True, **extra}
    job = enqueue_job(
        db,
        org_id,
        job_type=job_type,
        assignee_id=assignee,
        created_by=created_by,
        request_text=request_text,
        meta=meta,
    )

    task = db.query(Task).filter(Task.id == task_id, Task.org_id == org_id).first()
    if task and task.status == "todo":
        task.status = "in_progress"
        db.commit()

    threading.Thread(target=_run_job_safe, args=(job.id,), daemon=True).start()
    return job


def tick_unqueued_ai_tasks(db: Session, limit: int = 5) -> None:
    """Pick up AI-assigned todo tasks that never got a background job."""
    from app.models import OrgAIEmployee

    pending = (
        db.query(Task)
        .filter(
            Task.status == "todo",
            Task.assignee_type == "ai",
            Task.ai_employee_id.isnot(None),
        )
        .order_by(Task.created_at.asc())
        .limit(limit)
        .all()
    )
    for task in pending:
        if _task_has_active_job(db, task.org_id, task.id):
            continue
        emp = db.get(OrgAIEmployee, task.ai_employee_id)
        if not emp:
            continue
        enqueue_task_work(
            db,
            task.org_id,
            task.id,
            emp.template_id,
            task.title,
            task.description,
            task.created_by or "System",
        )


def job_ack(job: AgentJob, org: Organization) -> str:
    name = job.created_by
    if job.job_type == "social_post":
        return (
            f"Got it, {name}! I'm drafting the launch post now"
            + (" with Tara's guidance" if "tara" in _meta(job).get("collaborators", []) else "")
            + ". I'll notify you and Maya when it's ready for review — assign me other work meanwhile."
        )
    if job.job_type == "leads_sheet":
        city = _meta(job).get("city") or parse_city(job.request_text)
        count = _meta(job).get("count") or parse_count(job.request_text)
        return (
            f"On it, {name}! Researching top {count} leads in {city}. "
            "I'll post the Google Sheet here when ready (1–2 min)."
        )
    if job.job_type == "marketing_doc":
        title = _meta(job).get("title") or _strategy_title(job.request_text, org)
        return (
            f"Got it, {name}! Drafting \"{title}\" in Google Docs now. "
            "I'll message you when it's ready for review."
        )
    if job.job_type == "send_post_email":
        to = _meta(job).get("to", "the recipient")
        return f"Queued — I'll email the post to {to} as soon as Riya's draft is ready."
    if job.job_type == "meeting_task":
        return (
            f"On it, {name}! I'll keep working on this after the meeting until it's done — "
            "you'll see progress on the task board."
        )
    return f"Working on your request, {name}…"


def detect_work_jobs(
    db: Session,
    org_id: str,
    user_name: str,
    user_text: str,
    tokens: list[str],
    responder_ids: list[str] | None = None,
    thread: str = "",
) -> list[AgentJob]:
    """Detect real work from a community message and enqueue jobs."""
    jobs: list[AgentJob] = []
    lower = user_text.lower()
    org = db.get(Organization, org_id)
    responders = set(responder_ids or [])
    collaborators = [t for t in tokens if t in ("tara", "maya", "kabir", "riya", "veer")]

    if "riya" in responders and (POST_INTENT.search(user_text) or POST_INTENT.search(thread)):
        # Skip if Riya already has an active post job
        active_riya = (
            db.query(AgentJob)
            .filter(
                AgentJob.org_id == org_id,
                AgentJob.job_type == "social_post",
                AgentJob.status.in_(("queued", "running", "waiting")),
            )
            .first()
        )
        if not active_riya:
            platform = "LinkedIn"
            if "instagram" in lower:
                platform = "Instagram"
            elif "linkedin" in lower:
                platform = "LinkedIn"
            elif "twitter" in lower or " x " in f" {lower} ":
                platform = "X"
            jobs.append(
                enqueue_job(
                    db,
                    org_id,
                    job_type="social_post",
                    assignee_id="riya",
                    created_by=user_name,
                    request_text=user_text or thread[-500:],
                    meta={
                        "collaborators": collaborators,
                        "platform": platform,
                        "wants_tara_guidance": True,
                        "notify_manager": True,
                    },
                )
            )

    if "veer" in responders and LEADS_INTENT.search(user_text):
        jobs.append(
            enqueue_job(
                db,
                org_id,
                job_type="leads_sheet",
                assignee_id="veer",
                created_by=user_name,
                request_text=user_text,
                meta={
                    "city": parse_city(user_text),
                    "count": parse_count(user_text),
                    "segment": parse_segment(user_text, org) if org else "B2B sales prospects",
                },
            )
        )

    org = db.get(Organization, org_id)
    if "tara" in responders and STRATEGY_INTENT.search(user_text) and not any(j.job_type == "social_post" for j in jobs):
        jobs.append(
            enqueue_job(
                db,
                org_id,
                job_type="marketing_doc",
                assignee_id="tara",
                created_by=user_name,
                request_text=user_text,
                meta={"title": _strategy_title(user_text, org) if org else "Marketing Strategy"},
            )
        )

    if re.search(r"send\s+(the\s+)?post|post\s+to", user_text, re.I):
        from app.services.kabir_email import _emails_in, wants_deferred_send_post, wants_send_post_now

        emails = _emails_in(user_text)
        if emails and (wants_deferred_send_post(user_text) or wants_send_post_now(user_text)):
            # Avoid duplicate queued send jobs
            existing = (
                db.query(AgentJob)
                .filter(
                    AgentJob.org_id == org_id,
                    AgentJob.job_type == "send_post_email",
                    AgentJob.status.in_(("queued", "waiting", "running")),
                )
                .first()
            )
            if not existing:
                jobs.append(
                    enqueue_job(
                        db,
                        org_id,
                        job_type="send_post_email",
                        assignee_id="kabir",
                        created_by=user_name,
                        request_text=user_text,
                        meta={"to": emails[-1], "retries": 0},
                    )
                )

    return jobs


def process_job(db: Session, job_id: str) -> None:
    job = db.get(AgentJob, job_id)
    if not job or job.status not in ("queued", "waiting"):
        return
    job.status = "running"
    job.started_at = datetime.utcnow()
    db.commit()

    meta = _meta(job)
    task_id = meta.get("task_id")
    if task_id:
        task = db.query(Task).filter(Task.id == task_id, Task.org_id == job.org_id).first()
        if task and task.status == "todo":
            task.status = "in_progress"
            db.commit()

    try:
        if job.job_type == "social_post":
            _process_social_post(db, job)
        elif job.job_type == "leads_sheet":
            _process_leads_sheet(db, job)
        elif job.job_type == "marketing_doc":
            _process_marketing_doc(db, job)
        elif job.job_type == "send_post_email":
            _process_send_post_email(db, job)
        elif job.job_type == "meeting_task":
            _process_meeting_task(db, job)
        else:
            job.status = "failed"
            job.error = f"Unknown job type {job.job_type}"
            db.commit()
    except Exception as exc:
        log.exception("Job %s failed", job_id)
        job.status = "failed"
        job.error = str(exc)[:500]
        job.completed_at = datetime.utcnow()
        meta = _meta(job)
        task_id = meta.get("task_id")
        if task_id:
            task = db.query(Task).filter(Task.id == task_id, Task.org_id == job.org_id).first()
            if task:
                task.status = "todo"
                task.result = f"Will retry: {str(exc)[:180]}"
        db.commit()
        _notify_failure(db, job, str(exc))


def _run_job_safe(job_id: str) -> None:
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        process_job(db, job_id)
    finally:
        db.close()
def tick_agent_jobs(max_jobs: int = 3) -> None:
    from app.database import SessionLocal

    db = SessionLocal()
    try:
        tick_unqueued_ai_tasks(db, limit=5)
        queued = (
            db.query(AgentJob)
            .filter(AgentJob.status.in_(("queued", "waiting")))
            .order_by(AgentJob.created_at.asc())
            .limit(max_jobs)
            .all()
        )
        for job in queued:
            process_job(db, job.id)
    except Exception:
        log.exception("Agent job tick failed")
    finally:
        db.close()


def _process_social_post(db: Session, job: AgentJob) -> None:
    org = db.get(Organization, job.org_id)
    if not org:
        return
    cfg = OrgConfig(db, org)
    meta = _meta(job)
    riya = get_employee(db, org.id, "riya")
    if not riya:
        raise RuntimeError("Riya not configured")

    platform = meta.get("platform", "LinkedIn")
    save_message(
        db,
        org.id,
        "ai",
        "riya",
        "Riya",
        f"Starting {platform} launch post for {job.created_by}…",
        author_avatar=riya.avatar,
    )

    guidance = ""
    if meta.get("wants_tara_guidance"):
        tara = get_employee(db, org.id, "tara")
        if tara:
            cn = company_name(org)
            profile = company_profile_for_ai(org, max_chars=2500)
            sys_prompt = (
                f"You are Tara, Marketing Strategist at {cn}. Give 4-6 bullet points of guidance "
                "for a social post about THIS company (see profile). Be specific. Plain text bullets only. English only."
            )
            guidance, _ = complete(
                cfg,
                tara.provider,
                sys_prompt,
                f"{profile}\n\nFounder request:\n{job.request_text}",
                model=cfg.model_for_employee(tara),
            )
            save_message(
                db,
                org.id,
                "ai",
                "tara",
                "Tara",
                f"Guidance for Riya's launch post:\n\n{guidance.strip()}",
                author_avatar=tara.avatar,
            )

    save_message(
        db,
        org.id,
        "ai",
        "riya",
        "Riya",
        "Writing the post draft now…",
        author_avatar=riya.avatar,
    )

    cn = company_name(org)
    profile = company_profile_for_ai(org, max_chars=2800)
    compose_sys = (
        f"You are Riya, Social Media Lead at {cn}. Write a compelling {platform} post "
        f"for {org.product or org.name}. Include emojis sparingly. "
        "Return plain post text only — no markdown headers. English only."
    )
    compose_user = f"{profile}\n\nFounder request:\n{job.request_text}\n\n"
    if guidance:
        compose_user += f"Tara's guidance:\n{guidance}\n\n"
    post_body, _ = complete(cfg, riya.provider, compose_sys, compose_user, model=cfg.model_for_employee(riya), temperature=0.7)

    result = run_tool(
        db,
        org,
        cfg,
        "Riya",
        "draft_social_post",
        {"platform": platform, "content": post_body.strip()},
        ai_employee_id="riya",
    )
    draft_match = DRAFT_ID_RE.search(result)
    draft_id = draft_match.group(1) if draft_match else None

    maya_feedback = ""
    if meta.get("notify_manager"):
        maya = get_employee(db, org.id, "maya")
        if maya:
            review_sys = (
                f"You are Maya, Manager at {cn}. Review this {platform} post draft for {org.product or org.name}. "
                "Give 3-5 bullet points: what works, what to improve, approval recommendation. English only."
            )
            maya_feedback, _ = complete(
                cfg,
                maya.provider,
                review_sys,
                f"{profile}\n\nFounder request:\n{job.request_text}\n\nDraft:\n{post_body.strip()}",
                model=cfg.model_for_employee(maya),
                temperature=0.5,
            )
            meta["maya_feedback"] = maya_feedback.strip()
            _save_meta(db, job, meta)
            save_message(
                db,
                org.id,
                "ai",
                "maya",
                "Maya",
                f"Review of Riya's draft{f' #{draft_id}' if draft_id else ''}:\n\n{maya_feedback.strip()}",
                author_avatar=maya.avatar,
            )

    preview = post_body.strip()[:600]
    if len(post_body.strip()) > 600:
        preview += "…"
    done_msg = (
        f"Done, {job.created_by}! Your {platform} launch post is ready"
        f"{f' — draft #{draft_id}' if draft_id else ''}.\n\n{preview}\n\n"
        f"Review and approve in Drafts."
    )
    save_message(db, org.id, "ai", "riya", "Riya", done_msg, author_avatar=riya.avatar)

    _finish_job_task(
        db,
        job,
        status="review",
        result=result[:400],
        done_by="Riya",
        assignee_template_id="riya",
        title=f"Post: {platform} launch",
        kpi_tag="social_post",
        description=preview[:500],
    )
    push_notification(
        db,
        org.id,
        "work_done",
        f"Riya: {platform} post ready",
        preview[:300],
        href="/drafts",
        requires_action=bool(draft_id),
        action_type="draft_review" if draft_id else None,
        action_payload={"draftId": draft_id} if draft_id else None,
    )
    if draft_id:
        from app.services.company_memory import index_deliverable

        index_deliverable(
            db, org.id, source_type="social_post", source_id=str(draft_id),
            title=f"{platform} post", excerpt=preview[:2000], url=None,
        )
    log_activity(db, org.id, "community", "Riya", result[:200], job.created_by)

    job.status = "done"
    job.result = result
    job.completed_at = datetime.utcnow()
    db.commit()

    _trigger_waiting_email_jobs(db, org.id)

    from app.services.kabir_email import _emails_in

    emails = _emails_in(job.request_text)
    if emails and draft_id:
        dup = (
            db.query(AgentJob)
            .filter(
                AgentJob.org_id == org.id,
                AgentJob.job_type == "send_post_email",
                AgentJob.status.in_(("queued", "waiting", "running")),
            )
            .first()
        )
        if not dup:
            email_job = enqueue_job(
                db,
                org.id,
                job_type="send_post_email",
                assignee_id="kabir",
                created_by=job.created_by,
                request_text=f"Email post draft #{draft_id} to {emails[-1]}",
                meta={"to": emails[-1], "retries": 0, "handoff_from": job.id},
            )
            threading.Thread(target=_run_job_safe, args=(email_job.id,), daemon=True).start()


def _workspace_execution_hint(db: Session, org_id: str, text: str) -> str:
    from app.services.google_oauth import google_status

    gs = google_status(db, org_id)
    wants_sheet = bool(LEADS_INTENT.search(text) or SHEET_INTENT.search(text))
    wants_doc = bool(STRATEGY_INTENT.search(text) or DOC_INTENT.search(text))
    lines: list[str] = []
    if gs.get("connected"):
        if wants_sheet:
            lines.append(
                "REQUIRED: Use create_leads_sheet — deliver a real Google Sheet URL, not plain text."
            )
        if wants_doc:
            lines.append(
                "REQUIRED: Use create_marketing_doc — deliver a real Google Doc URL, not plain text."
            )
        if not wants_sheet and not wants_doc:
            lines.append(
                "If this task needs a spreadsheet, use create_leads_sheet. "
                "If it needs a written deliverable, use create_marketing_doc."
            )
    elif wants_sheet or wants_doc:
        lines.append(
            "Google is not connected. Ask the founder to connect Google Account in Settings → Integrations."
        )
    return "\n".join(lines)


def _process_meeting_task(db: Session, job: AgentJob) -> None:
    """Execute a generic meeting-assigned task using the assignee's agent brain + tools."""
    from app.services.tools import run_agent_simple

    org = db.get(Organization, job.org_id)
    if not org:
        return

    job_type, _ = classify_task_job(job.request_text, None, job.assignee_id, org)
    if job_type == "leads_sheet":
        _process_leads_sheet(db, job)
        return
    if job_type == "marketing_doc":
        _process_marketing_doc(db, job)
        return
    if job_type == "social_post":
        _process_social_post(db, job)
        return

    cfg = OrgConfig(db, org)
    emp = get_employee(db, org.id, job.assignee_id)
    if not emp:
        raise RuntimeError(f"Agent {job.assignee_id} not configured")

    profile = company_profile_for_ai(org, max_chars=1200)
    from app.services.company_memory import memory_context

    mem = memory_context(db, org.id, job.request_text, limit=5)
    workspace_hint = _workspace_execution_hint(db, org.id, job.request_text)
    linked = _meta(job).get("task_id")
    suffix = (
        "This task was assigned in a live meeting. Execute it fully — use your tools when needed. "
        "Deliver concrete output the founder can use (Google Docs/Sheets when appropriate). "
        "Be specific to this company:\n"
        f"{profile[:1200]}"
    )
    if mem:
        suffix += f"\n\n{mem}"
    if workspace_hint:
        suffix += f"\n\n{workspace_hint}"
    result = run_agent_simple(
        db, org, cfg, emp, job.request_text, suffix, linked_task_id=linked,
    )

    _finish_job_task(
        db,
        job,
        status="review" if "draft" in result.lower() or "http" in result.lower() else "done",
        result=result[:4000],
        done_by=emp.name,
        assignee_template_id=emp.template_id,
        title=job.request_text[:80],
        kpi_tag="meeting",
        description=job.request_text[:500],
    )
    push_notification(
        db,
        org.id,
        "work_done",
        f"{emp.name}: meeting task complete",
        result[:300],
        href="/tasks",
    )
    log_activity(db, org.id, "task", emp.name, result[:200], job.created_by)

    job.status = "done"
    job.result = result[:4000]
    job.completed_at = datetime.utcnow()
    db.commit()


def _process_leads_sheet(db: Session, job: AgentJob) -> None:
    from app.services.google_oauth import google_status

    org = db.get(Organization, job.org_id)
    if not org:
        return
    if not google_status(db, org.id).get("connected"):
        raise RuntimeError(
            "Google Account not connected — connect in Settings → Integrations to create Sheets."
        )
    cfg = OrgConfig(db, org)
    emp = get_employee(db, org.id, "veer")
    meta = _meta(job)
    linked = meta.get("task_id")
    result = run_tool(
        db,
        org,
        cfg,
        "Veer",
        "create_leads_sheet",
        {
            "city": meta.get("city") or parse_city(job.request_text),
            "count": meta.get("count") or parse_count(job.request_text),
            "segment": meta.get("segment") or parse_segment(job.request_text, org),
            "brief": job.request_text,
            "created_by": job.created_by,
        },
        ai_employee_id="veer",
        linked_task_id=linked,
    )
    save_message(
        db,
        org.id,
        "ai",
        "veer",
        "Veer",
        f"Done, {job.created_by}! Here's your lead list:\n\n{result}",
        author_avatar=emp.avatar if emp else None,
    )
    push_notification(db, org.id, "work_done", "Veer: leads sheet ready", result[:400], href="/tasks")
    if not linked:
        _finish_job_task(
            db,
            job,
            status="done",
            result=result[:4000],
            done_by="Veer",
            assignee_template_id="veer",
            title=f"Leads: {meta.get('city') or parse_city(job.request_text)}",
            kpi_tag="google_sheet",
        )
    job.status = "done"
    job.result = result
    job.completed_at = datetime.utcnow()
    db.commit()


def _process_marketing_doc(db: Session, job: AgentJob) -> None:
    from app.services.google_oauth import google_status

    org = db.get(Organization, job.org_id)
    if not org:
        return
    if not google_status(db, org.id).get("connected"):
        raise RuntimeError(
            "Google Account not connected — connect in Settings → Integrations to create Docs."
        )
    cfg = OrgConfig(db, org)
    emp = get_employee(db, org.id, "tara")
    linked = _meta(job).get("task_id")
    prior = recent_context(db, org.id)
    result = try_tara_strategy(
        db, org, cfg, job.created_by, job.request_text, prior, linked_task_id=linked,
    )
    if not result:
        raise RuntimeError("Could not create marketing doc")
    save_message(
        db,
        org.id,
        "ai",
        "tara",
        "Tara",
        f"Hey {job.created_by} — I'm done! Please review:\n\n{result}",
        author_avatar=emp.avatar if emp else None,
    )
    push_notification(db, org.id, "work_done", "Tara: marketing strategy ready", result[:400], href="/tasks")
    if not linked:
        _finish_job_task(
            db,
            job,
            status="review",
            result=result[:4000],
            done_by="Tara",
            assignee_template_id="tara",
            title=_meta(job).get("title") or "Marketing strategy",
            kpi_tag="google_doc",
        )
    job.status = "done"
    job.result = result
    job.completed_at = datetime.utcnow()
    db.commit()


def _latest_social_draft(db: Session, org_id: str) -> Draft | None:
    return (
        db.query(Draft)
        .filter(Draft.org_id == org_id, Draft.kind == "social_post")
        .order_by(Draft.id.desc())
        .first()
    )


def _process_send_post_email(db: Session, job: AgentJob) -> None:
    org = db.get(Organization, job.org_id)
    if not org:
        return
    meta = _meta(job)
    to = meta.get("to", "")
    draft = _latest_social_draft(db, org.id)
    if not draft:
        retries = int(meta.get("retries", 0)) + 1
        meta["retries"] = retries
        if retries > 30:
            job.status = "failed"
            job.error = "No post draft from Riya after waiting"
            job.completed_at = datetime.utcnow()
            _save_meta(db, job, meta)
            _notify_failure(db, job, "Riya's post draft wasn't ready in time.")
            return
        job.status = "waiting"
        _save_meta(db, job, meta)
        return

    cfg = OrgConfig(db, org)
    platform = json.loads(draft.meta_json or "{}").get("platform", "Launch")
    subject = f"{platform} post — {draft.title}"
    body = draft.body or ""
    result = run_tool(
        db,
        org,
        cfg,
        "Kabir",
        "send_email",
        {"to": to, "subject": subject, "body": body, "created_by": job.created_by},
        ai_employee_id="kabir",
    )
    kabir = get_employee(db, org.id, "kabir")
    save_message(
        db,
        org.id,
        "ai",
        "kabir",
        "Kabir",
        f"Done, {job.created_by}! Sent Riya's post (draft #{draft.id}) to {to}.\n\n{result}",
        author_avatar=kabir.avatar if kabir else None,
    )
    push_notification(db, org.id, "work_done", f"Kabir: post emailed to {to}", result[:300], href="/community")
    job.status = "done"
    job.result = result
    job.completed_at = datetime.utcnow()
    db.commit()


def _trigger_waiting_email_jobs(db: Session, org_id: str) -> None:
    waiting = (
        db.query(AgentJob)
        .filter(
            AgentJob.org_id == org_id,
            AgentJob.job_type == "send_post_email",
            AgentJob.status == "waiting",
        )
        .all()
    )
    for w in waiting:
        w.status = "queued"
    db.commit()
    for w in waiting:
        process_job(db, w.id)


def _notify_failure(db: Session, job: AgentJob, err: str) -> None:
    emp = get_employee(db, job.org_id, job.assignee_id)
    name = emp.name if emp else job.assignee_id.title()
    save_message(
        db,
        job.org_id,
        "ai",
        job.assignee_id,
        name,
        f"Sorry {job.created_by}, I couldn't finish: {err[:300]}",
        author_avatar=emp.avatar if emp else None,
    )
    push_notification(db, job.org_id, "error", f"{name} task failed", err[:200], href="/community")
