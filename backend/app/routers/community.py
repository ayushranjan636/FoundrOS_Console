from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request
import re
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_org_context, require_onboarding_done
from app.services.chat_attachments import attachment_meta, attachments_context, get_attachment, save_attachment
from app.services.community import get_history, list_participants, run_community_post, save_message, message_dict
from app.services.org_config import OrgConfig
from app.services.webhooks import dispatch_webhook

router = APIRouter(prefix="/workspace/community", tags=["community"])


class CommunityPostIn(BaseModel):
    message: str
    attachmentIds: list[str] | None = None


@router.get("/participants")
def community_participants(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    return {"participants": list_participants(db, org.id)}


@router.get("/messages")
def community_messages(after: str | None = None, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    from app.services.work_queue import active_assignee_ids

    return {
        "messages": get_history(db, org.id, after_id=after),
        "workingAgents": active_assignee_ids(db, org.id),
    }


@router.post("/messages")
async def community_post(
    request: Request,
    background_tasks: BackgroundTasks,
    ctx=Depends(get_org_context),
    db: Session = Depends(get_db),
):
    user, org, _ = ctx
    require_onboarding_done(org)
    cfg = OrgConfig(db, org)
    if not cfg.ai_ready():
        raise HTTPException(400, "Add an AI provider key in Settings.")

    text = ""
    att_meta: list[dict] = []
    ct = request.headers.get("content-type", "")
    if "application/json" in ct:
        body = CommunityPostIn(**await request.json())
        text = body.message.strip()
        if body.attachmentIds:
            for aid in body.attachmentIds:
                att = get_attachment(db, org.id, aid)
                if att:
                    att_meta.append(attachment_meta(att))
    else:
        form = await request.form()
        text = str(form.get("message") or "").strip()
        raw_ids = form.get("attachmentIds")
        if raw_ids:
            import json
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

    ctx_block = attachments_context(db, org.id, [a["id"] for a in att_meta])
    full_text = text
    if ctx_block:
        full_text = f"{text}\n\n{ctx_block}".strip() if text else ctx_block
    if not full_text:
        raise HTTPException(400, "Message or attachment required.")

    user_msg = save_message(
        db,
        org.id,
        "user",
        user.id,
        user.name,
        text or "(attachment)",
        mentions=[{"type": "user", "id": user.id, "name": user.name}],
    )
    dispatch_webhook(db, org.id, "community", {"author": user.name, "message": text, "attachments": len(att_meta)})

    from app.config import settings as app_settings
    if app_settings.external_meeting_enabled:
        from app.plugins import run_maya_chat_hooks
        from app.plugins.external_meeting.meeting_links import is_join_command
        from app.services.org_config import get_employee

        if is_join_command(full_text) or re.search(r"\bmaya\b", full_text, re.I):
            hooked = run_maya_chat_hooks(db, org, user, cfg, full_text)
            if hooked:
                maya = get_employee(db, org.id, "maya")
                ai_msg = save_message(
                    db,
                    org.id,
                    "ai",
                    "maya",
                    maya.name if maya else "Maya",
                    hooked,
                    author_avatar=maya.avatar if maya else None,
                )
                return {
                    "message": message_dict(user_msg),
                    "replies": [message_dict(ai_msg)],
                    "tasksCreated": [],
                    "responders": ["maya"],
                    "workingAgents": [],
                    "attachments": att_meta,
                }

    try:
        result = run_community_post(db, org, cfg, user.name, full_text, background_tasks=background_tasks)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except RuntimeError as e:
        raise HTTPException(503, str(e))

    return {
        "message": message_dict(user_msg),
        "replies": result["replies"],
        "tasksCreated": result.get("tasksCreated", []),
        "responders": result.get("responders", []),
        "workingAgents": result.get("workingAgents", []),
        "attachments": att_meta,
    }
