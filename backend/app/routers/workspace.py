import json

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_org_context, require_onboarding_done
from app.models import ActivityLog, Draft, MeetingLine, Task, UsageEvent
from app.services.agents import add_meeting_line, handle_direct, handle_message, recent_meeting_context, run_meeting, run_meeting_turn
from app.services.chat_attachments import attachment_meta, attachments_context, get_attachment, save_attachment
from app.services.chat_store import get_chat_history, save_chat_exchange
from app.services.webhooks import dispatch_webhook
from app.services.llm import complete
from app.services.meetings import create_tasks_from_actions
from app.services.notifications import list_notifications, mark_all_read, mark_read, unread_count
from app.services.org_config import OrgConfig, get_employee, list_employees, can_manage_org
from app.services.sarvam import speech_to_text, text_to_speech
from app.services.tools import log_activity

router = APIRouter(prefix="/workspace", tags=["workspace"])


def _cfg(db: Session, org) -> OrgConfig:
    return OrgConfig(db, org)


@router.get("/status")
def status(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    cfg = _cfg(db, org)
    model = cfg.model_for("openai") if cfg.openai_key() else cfg.model_for("anthropic") if cfg.anthropic_key() else "—"
    return {
        "company": org.name,
        "logo": org.logo,
        "model": model,
        "aiReady": cfg.ai_ready(),
        "voiceReady": cfg.voice_ready(),
        "enableVisuals": org.enable_visuals,
    }


@router.get("/employees")
def employees(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    cfg = _cfg(db, org)
    emps = list_employees(db, org.id)
    return {
        "employees": [
            {
                "id": e.template_id,
                "name": e.name,
                "role": e.role,
                "department": e.department,
                "gender": e.gender,
                "provider": e.provider,
                "llmModel": e.llm_model or cfg.model_for(e.provider),
                "voice": e.voice,
                "avatar": e.avatar,
                "color": e.color,
                "isManager": e.is_manager,
            }
            for e in emps
        ]
    }


class ChatIn(BaseModel):
    message: str
    employeeId: str | None = None
    attachmentIds: list[str] | None = None


@router.post("/chat/attachments")
async def chat_upload_attachment(
    ctx=Depends(get_org_context),
    db: Session = Depends(get_db),
    file: UploadFile = File(...),
):
    _, org, _ = ctx
    require_onboarding_done(org)
    data = await file.read()
    try:
        att = save_attachment(db, org.id, file.filename or "file", data, file.content_type)
    except ValueError as e:
        raise HTTPException(400, str(e))
    return attachment_meta(att)


@router.get("/chat/attachments/{attachment_id}")
def chat_download_attachment(attachment_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    att = get_attachment(db, org.id, attachment_id)
    if not att:
        raise HTTPException(404, "Attachment not found")
    return FileResponse(att.storage_path, media_type=att.mime_type, filename=att.filename)


@router.get("/chat/history")
def chat_history(employeeId: str | None = None, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    return {"messages": get_chat_history(db, org.id, employeeId)}


@router.post("/chat")
async def chat(request: Request, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    cfg = _cfg(db, org)
    if not cfg.ai_ready():
        raise HTTPException(400, "Add an AI provider key in Settings.")

    user_text = ""
    employee_id: str | None = None
    att_meta: list[dict] = []

    ct = request.headers.get("content-type", "")
    if "application/json" in ct:
        body = ChatIn(**await request.json())
        user_text = body.message.strip()
        employee_id = body.employeeId
        if body.attachmentIds:
            for aid in body.attachmentIds:
                att = get_attachment(db, org.id, aid)
                if att:
                    att_meta.append(attachment_meta(att))
    else:
        form = await request.form()
        user_text = str(form.get("message") or "").strip()
        employee_id = str(form.get("employeeId") or "") or None
        raw_ids = form.get("attachmentIds")
        if raw_ids:
            try:
                ids = json.loads(str(raw_ids))
            except json.JSONDecodeError:
                ids = []
            for aid in ids:
                att = get_attachment(db, org.id, aid)
                if att:
                    att_meta.append(attachment_meta(att))
        for key, val in form.multi_items():
            if key == "files" and hasattr(val, "read"):
                data = await val.read()
                try:
                    att = save_attachment(db, org.id, val.filename or "file", data, val.content_type)
                    att_meta.append(attachment_meta(att))
                except ValueError as e:
                    raise HTTPException(400, str(e))

    if not user_text and not att_meta:
        raise HTTPException(400, "Message or attachment required.")

    ctx_block = attachments_context(db, org.id, [a["id"] for a in att_meta])
    prompt = user_text
    if ctx_block:
        prompt = f"{user_text}\n\n{ctx_block}".strip() if user_text else ctx_block

    try:
        if employee_id:
            reply = handle_direct(db, org, cfg, employee_id, prompt)
            save_chat_exchange(db, org.id, employee_id, user_text or "(attachment)", reply, att_meta or None)
            dispatch_webhook(db, org.id, "chat", {"type": "direct", "employeeId": employee_id, "message": user_text, "attachments": len(att_meta)})
        else:
            reply = handle_message(db, org, cfg, prompt)
            save_chat_exchange(db, org.id, None, user_text or "(attachment)", reply, att_meta or None)
            dispatch_webhook(db, org.id, "chat", {"type": "team", "message": user_text, "attachments": len(att_meta)})
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {"reply": reply, "attachments": att_meta}


@router.get("/notifications")
def notifications(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    items = []
    for n in list_notifications(db, org.id, limit=25, unread_only=True):
        items.append({
            "id": n.id,
            "kind": n.kind,
            "title": n.title,
            "subtitle": (n.body or "")[:160],
            "href": n.href or "/",
            "ts": n.created_at.isoformat(),
            "requiresAction": n.requires_action,
            "actionType": n.action_type,
            "read": n.read,
        })
    return {"count": unread_count(db, org.id), "items": items}


@router.post("/notifications/read-all")
def notifications_read_all(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    cleared = mark_all_read(db, org.id)
    return {"ok": True, "cleared": cleared, "count": 0}


@router.post("/notifications/{notification_id}/read")
def notification_mark_read(notification_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    if notification_id in ("inbox", "tasks"):
        return {"ok": True}
    mark_read(db, org.id, notification_id)
    return {"ok": True, "count": unread_count(db, org.id)}


@router.get("/briefing")
def briefing(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    cfg = _cfg(db, org)
    pending = db.query(Draft).filter(Draft.org_id == org.id, Draft.status == "pending").count()
    open_tasks = db.query(Task).filter(Task.org_id == org.id, Task.status != "done").count()
    done_tasks = db.query(Task).filter(Task.org_id == org.id, Task.status == "done").count()
    recent = (
        db.query(ActivityLog)
        .filter(ActivityLog.org_id == org.id)
        .order_by(ActivityLog.id.desc())
        .limit(8)
        .all()
    )
    summary_lines = [f"- {a.actor}: {a.content[:120]}" for a in reversed(recent)]
    manager = next((e for e in list_employees(db, org.id) if e.is_manager), None)
    text = ""
    if cfg.ai_ready() and manager:
        try:
            system = f"You are {manager.name}, Chief of Staff at {org.name}. Give a concise morning briefing in English (3-5 bullets)."
            user = f"Pending drafts: {pending}. Open tasks: {open_tasks}. Done tasks: {done_tasks}.\nRecent activity:\n" + "\n".join(summary_lines or ["No recent activity."])
            text, _ = complete(cfg, manager.provider, system, user, model=cfg.model_for_employee(manager))
        except RuntimeError:
            text = ""
    if not text:
        text = f"Good morning. You have {pending} drafts awaiting approval and {open_tasks} open tasks."
    return {
        "briefing": text,
        "stats": {"pendingDrafts": pending, "openTasks": open_tasks, "doneTasks": done_tasks},
        "recentActivity": [
            {"id": a.id, "kind": a.kind, "actor": a.actor, "content": a.content, "ts": a.created_at.isoformat()}
            for a in reversed(recent)
        ],
    }


@router.get("/inbox")
def inbox(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    rows = db.query(Draft).filter(Draft.org_id == org.id, Draft.status == "pending").order_by(Draft.id.desc()).limit(30).all()
    return {
        "count": len(rows),
        "items": [
            {
                "id": d.id,
                "ts": d.created_at.isoformat(),
                "author": d.author,
                "kind": d.kind,
                "title": d.title,
                "body": d.body,
                "image": d.image,
                "status": d.status,
            }
            for d in rows
        ],
    }


@router.get("/search")
def search(q: str = "", ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    q = q.strip().lower()
    if not q:
        return {"results": []}
    results = []
    for t in db.query(Task).filter(Task.org_id == org.id).limit(100).all():
        if q in (t.title or "").lower() or q in (t.description or "").lower():
            results.append({"type": "task", "id": t.id, "title": t.title, "subtitle": t.status, "href": "/tasks"})
    for d in db.query(Draft).filter(Draft.org_id == org.id).limit(100).all():
        if q in (d.title or "").lower() or q in (d.body or "").lower():
            href = "/inbox" if d.status == "pending" else "/drafts"
            results.append({"type": "draft", "id": d.id, "title": d.title, "subtitle": d.status, "href": href})
    for a in db.query(ActivityLog).filter(ActivityLog.org_id == org.id).order_by(ActivityLog.id.desc()).limit(100).all():
        if q in (a.content or "").lower() or q in (a.actor or "").lower():
            results.append({"type": "activity", "id": a.id, "title": a.actor, "subtitle": a.content[:100], "href": "/"})
    return {"results": results[:25]}


@router.get("/activity")
def activity(since: int = 0, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    q = db.query(ActivityLog).filter(ActivityLog.org_id == org.id)
    if since:
        q = q.filter(ActivityLog.id > since)
    items = q.order_by(ActivityLog.id.asc()).limit(50).all()
    return {
        "items": [
            {
                "id": i.id,
                "ts": i.created_at.isoformat(),
                "kind": i.kind,
                "actor": i.actor,
                "target": i.target,
                "content": i.content,
            }
            for i in items
        ]
    }


@router.get("/drafts")
def drafts(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    rows = db.query(Draft).filter(Draft.org_id == org.id).order_by(Draft.id.desc()).limit(50).all()
    return {
        "items": [
            {
                "id": d.id,
                "ts": d.created_at.isoformat(),
                "author": d.author,
                "kind": d.kind,
                "title": d.title,
                "body": d.body,
                "image": d.image,
                "status": d.status,
                "meta": json.loads(d.meta_json or "{}"),
            }
            for d in rows
        ]
    }


class DraftActionIn(BaseModel):
    action: str


@router.post("/drafts/{draft_id}")
def draft_action(draft_id: int, body: DraftActionIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    d = db.query(Draft).filter(Draft.id == draft_id, Draft.org_id == org.id).first()
    if not d:
        raise HTTPException(404, "Draft not found.")
    if body.action == "approve":
        d.status = "approved"
    elif body.action == "reject":
        d.status = "rejected"
    else:
        raise HTTPException(400, "Invalid action.")
    db.commit()
    return {"ok": True}


@router.get("/tasks")
def get_tasks(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    rows = db.query(Task).filter(Task.org_id == org.id).order_by(Task.created_at.desc()).all()
    return {
        "tasks": [
            {
                "id": t.id,
                "title": t.title,
                "description": t.description,
                "status": t.status,
                "priority": t.priority,
                "assigneeType": t.assignee_type,
                "dueAt": t.due_at.isoformat() if t.due_at else None,
                "createdAt": t.created_at.isoformat(),
            }
            for t in rows
        ]
    }


class TaskIn(BaseModel):
    title: str
    description: str | None = None
    status: str = "todo"
    priority: str = "medium"
    assigneeType: str = "ai"
    dueAt: str | None = None


class TaskUpdateIn(BaseModel):
    status: str | None = None
    priority: str | None = None
    title: str | None = None


@router.patch("/tasks/{task_id}")
def update_task(task_id: str, body: TaskUpdateIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    t = db.query(Task).filter(Task.id == task_id, Task.org_id == org.id).first()
    if not t:
        raise HTTPException(404, "Task not found.")
    if body.status is not None:
        t.status = body.status
    if body.priority is not None:
        t.priority = body.priority
    if body.title is not None:
        t.title = body.title
    db.commit()
    return {"ok": True}


@router.post("/tasks")
def create_task(body: TaskIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    from datetime import datetime

    _, org, _ = ctx
    due = None
    if body.dueAt:
        try:
            due = datetime.fromisoformat(body.dueAt.replace("Z", ""))
        except ValueError:
            due = None
    t = Task(
        org_id=org.id,
        title=body.title,
        description=body.description,
        status=body.status,
        priority=body.priority,
        assignee_type=body.assigneeType,
        due_at=due,
    )
    db.add(t)
    db.commit()
    log_activity(db, org.id, "tool", "You", f"Created task: {body.title}")
    return {"ok": True, "id": t.id}


@router.get("/analytics")
def analytics(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    from datetime import datetime, timedelta

    from app.models import ChatMessage, ProactiveInsight

    _, org, _ = ctx
    drafts = db.query(Draft).filter(Draft.org_id == org.id).count()
    pending_drafts = db.query(Draft).filter(Draft.org_id == org.id, Draft.status == "pending").count()
    activity = db.query(ActivityLog).filter(ActivityLog.org_id == org.id).count()
    meetings = db.query(ActivityLog).filter(ActivityLog.org_id == org.id, ActivityLog.kind == "meeting").count()
    messages = db.query(ChatMessage).filter(ChatMessage.org_id == org.id).count()
    tasks = db.query(Task).filter(Task.org_id == org.id).all()
    tasks_done = sum(1 for t in tasks if t.status == "done")
    tasks_open = sum(1 for t in tasks if t.status != "done")
    by_status = {"todo": 0, "in_progress": 0, "review": 0, "done": 0}
    for t in tasks:
        by_status[t.status] = by_status.get(t.status, 0) + 1

    emps = list_employees(db, org.id)
    by_employee = []
    for e in emps:
        msgs = db.query(ActivityLog).filter(ActivityLog.org_id == org.id, ActivityLog.actor == e.name).count()
        assigned = db.query(Task).filter(Task.org_id == org.id, Task.ai_employee_id == e.id).count()
        by_employee.append({
            "id": e.template_id,
            "name": e.name,
            "role": e.role,
            "avatar": e.avatar,
            "messages": msgs,
            "provider": e.provider,
            "tasksAssigned": assigned,
        })

    weekly = []
    for i in range(6, -1, -1):
        day = datetime.utcnow().date() - timedelta(days=i)
        start = datetime.combine(day, datetime.min.time())
        end = start + timedelta(days=1)
        cnt = db.query(ActivityLog).filter(
            ActivityLog.org_id == org.id,
            ActivityLog.created_at >= start,
            ActivityLog.created_at < end,
        ).count()
        weekly.append({"day": day.strftime("%a"), "date": day.isoformat(), "count": cnt})

    recent = (
        db.query(ActivityLog)
        .filter(ActivityLog.org_id == org.id)
        .order_by(ActivityLog.id.desc())
        .limit(12)
        .all()
    )
    insights = (
        db.query(ProactiveInsight)
        .filter(ProactiveInsight.org_id == org.id)
        .order_by(ProactiveInsight.created_at.desc())
        .limit(5)
        .all()
    )
    usage_inr = sum(e.cost_inr for e in db.query(UsageEvent).filter(UsageEvent.org_id == org.id).all())
    budget = org.budget_inr or 0

    return {
        "totals": {
            "drafts": drafts,
            "pendingDrafts": pending_drafts,
            "meetings": meetings,
            "messages": messages,
            "tasksDone": tasks_done,
            "tasksOpen": tasks_open,
            "activity": activity,
            "teamSize": len(emps),
        },
        "tasksByStatus": by_status,
        "weeklyActivity": weekly,
        "byEmployee": by_employee,
        "insights": [{"id": i.id, "title": i.title, "body": i.body, "ts": i.created_at.isoformat()} for i in insights],
        "timeline": [
            {"id": a.id, "kind": a.kind, "actor": a.actor, "content": a.content[:160], "ts": a.created_at.isoformat()}
            for a in recent
        ],
        "billing": {
            "spentInr": round(usage_inr, 2),
            "budgetInr": budget,
            "budgetUsedPct": round((usage_inr / budget * 100), 1) if budget > 0 else 0,
        },
    }


@router.get("/billing")
def billing(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    events = db.query(UsageEvent).filter(UsageEvent.org_id == org.id).order_by(UsageEvent.created_at.desc()).limit(50).all()
    total_inr = sum(e.cost_inr for e in events)
    total_usd = sum(e.cost_usd for e in events)
    by_service: dict[str, float] = {}
    for e in events:
        by_service[e.service] = by_service.get(e.service, 0) + e.cost_inr
    budget = org.budget_inr or 0
    remaining = max(0, budget - total_inr) if budget > 0 else None
    return {
        "totalInr": total_inr,
        "totalUsd": total_usd,
        "budgetInr": budget,
        "remainingInr": remaining,
        "limitReached": budget > 0 and total_inr >= budget,
        "nearLimit": budget > 0 and total_inr >= budget * 0.85,
        "budgetUsedPct": round((total_inr / budget * 100), 1) if budget > 0 else 0,
        "byService": by_service,
        "events": [
            {
                "id": e.id,
                "service": e.service,
                "provider": e.provider,
                "units": e.units,
                "unitType": e.unit_type,
                "costInr": e.cost_inr,
                "createdAt": e.created_at.isoformat(),
            }
            for e in events
        ],
    }


class BillingLimitIn(BaseModel):
    budgetInr: float


@router.post("/billing/limit")
def set_billing_limit(body: BillingLimitIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    if body.budgetInr < 0:
        raise HTTPException(400, "Limit must be zero or positive")
    org.budget_inr = body.budgetInr
    db.commit()
    return {"ok": True, "budgetInr": org.budget_inr}


@router.post("/meetings/speak")
async def meeting_speak(
    ctx=Depends(get_org_context),
    db: Session = Depends(get_db),
    text: str | None = Form(None),
    participantIds: str | None = Form(None),
    audio: UploadFile | None = File(None),
):
    _, org, _ = ctx
    require_onboarding_done(org)
    cfg = _cfg(db, org)
    if not cfg.ai_ready():
        raise HTTPException(400, "Add an AI provider key in Settings.")
    user_text = (text or "").strip()
    if audio and not user_text:
        data = await audio.read()
        user_text = await speech_to_text(data, audio.filename or "speech.webm", cfg)
    if not user_text:
        raise HTTPException(400, "Could not hear anything.")
    pids = None
    if participantIds:
        try:
            pids = json.loads(participantIds)
        except json.JSONDecodeError:
            pids = None
    add_meeting_line(db, org.id, "you", "You", user_text)
    result = run_meeting_turn(db, org, cfg, user_text, pids)
    created_tasks = create_tasks_from_actions(db, org.id, result.get("actions") or [])
    replies = []
    for u in result["conversation"]:
        emp = get_employee(db, org.id, u["id"])
        if not emp:
            continue
        add_meeting_line(db, org.id, emp.template_id, emp.name, u["text"])
        audio_url = await text_to_speech(u["text"], emp.voice, cfg)
        replies.append(
            {
                "id": emp.template_id,
                "name": emp.name,
                "role": emp.role,
                "avatar": emp.avatar,
                "color": emp.color,
                "gender": emp.gender,
                "text": u["text"],
                "audio": audio_url,
            }
        )
    return {"userText": user_text, "replies": replies, "confirmed": result["confirmed"], "artifacts": result["artifacts"], "tasksCreated": created_tasks}


@router.post("/calls/speak")
async def call_speak(
    ctx=Depends(get_org_context),
    db: Session = Depends(get_db),
    employeeId: str = Form(...),
    text: str | None = Form(None),
    audio: UploadFile | None = File(None),
):
    _, org, _ = ctx
    require_onboarding_done(org)
    cfg = _cfg(db, org)
    emp = get_employee(db, org.id, employeeId)
    if not emp:
        raise HTTPException(404, "Employee not found.")
    user_text = (text or "").strip()
    if audio and not user_text:
        data = await audio.read()
        user_text = await speech_to_text(data, audio.filename or "speech.webm", cfg)
    if not user_text:
        raise HTTPException(400, "Could not hear anything.")
    reply_text = handle_direct(db, org, cfg, employeeId, user_text)
    save_chat_exchange(db, org.id, employeeId, user_text, reply_text)
    audio_url = await text_to_speech(reply_text, emp.voice, cfg)
    return {
        "userText": user_text,
        "reply": {
            "id": emp.template_id,
            "name": emp.name,
            "role": emp.role,
            "avatar": emp.avatar,
            "color": emp.color,
            "gender": emp.gender,
            "text": reply_text,
            "audio": audio_url,
        },
    }
