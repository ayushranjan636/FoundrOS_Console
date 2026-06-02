import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_org_context, require_onboarding_done
from app.models import MeetingSession, Notification, OrgIntegration, ProactiveInsight, uid
from app.services.meetings import run_autonomous_standup
from app.services.notifications import mark_read, push_notification
from app.services.org_config import OrgConfig, can_manage_org

router = APIRouter(prefix="/workspace/automation", tags=["automation"])


class AutomationSettingsIn(BaseModel):
    standupTime: str | None = None
    standupEnabled: bool | None = None
    autopilotStandup: bool | None = None
    proactiveIdeasEnabled: bool | None = None


class NotificationActionIn(BaseModel):
    action: str


@router.get("/settings")
def get_automation_settings(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    integrations = db.query(OrgIntegration).filter(OrgIntegration.org_id == org.id).all()
    return {
        "standupTime": org.standup_time or "20:00",
        "standupEnabled": org.standup_enabled,
        "autopilotStandup": org.autopilot_standup,
        "proactiveIdeasEnabled": org.proactive_ideas_enabled,
        "integrations": [{"provider": i.provider, "status": i.status} for i in integrations],
    }


@router.post("/settings")
def save_automation_settings(body: AutomationSettingsIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    if body.standupTime is not None:
        org.standup_time = body.standupTime
    if body.standupEnabled is not None:
        org.standup_enabled = body.standupEnabled
    if body.autopilotStandup is not None:
        org.autopilot_standup = body.autopilotStandup
    if body.proactiveIdeasEnabled is not None:
        org.proactive_ideas_enabled = body.proactiveIdeasEnabled
    db.commit()
    return {"ok": True}


@router.get("/insights")
def proactive_insights(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    rows = db.query(ProactiveInsight).filter(ProactiveInsight.org_id == org.id).order_by(ProactiveInsight.created_at.desc()).limit(20).all()
    return {"items": [{"id": r.id, "title": r.title, "body": r.body, "ts": r.created_at.isoformat()} for r in rows]}


@router.post("/integrations/{provider}/connect")
def connect_integration(provider: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    allowed = {"google_sheets", "google_docs", "gmail"}
    if provider not in allowed:
        raise HTTPException(400, "Unknown integration")
    row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org.id, OrgIntegration.provider == provider).first()
    if not row:
        row = OrgIntegration(id=uid(), org_id=org.id, provider=provider)
        db.add(row)
    row.status = "pending_oauth"
    row.config_json = json.dumps({"note": "Connect Google OAuth credentials in production deployment"})
    db.commit()
    push_notification(db, org.id, "integration", f"{provider} connection requested", "OAuth setup pending — see PRODUCTION.md", href="/settings")
    return {"ok": True, "status": "pending_oauth"}


@router.get("/meetings")
def list_meeting_sessions(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    rows = db.query(MeetingSession).filter(MeetingSession.org_id == org.id).order_by(MeetingSession.created_at.desc()).limit(20).all()
    return {
        "items": [
            {
                "id": s.id,
                "title": s.title,
                "status": s.status,
                "minutes": s.minutes,
                "scheduledAt": s.scheduled_at.isoformat() if s.scheduled_at else None,
                "endedAt": s.ended_at.isoformat() if s.ended_at else None,
            }
            for s in rows
        ]
    }


@router.post("/notifications/{notification_id}/action")
def notification_action(notification_id: str, body: NotificationActionIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    require_onboarding_done(org)
    n = db.query(Notification).filter(Notification.id == notification_id, Notification.org_id == org.id).first()
    if not n:
        raise HTTPException(404, "Notification not found")
    payload = json.loads(n.action_payload_json or "{}")
    if n.action_type == "standup_start" and body.action == "approve":
        session = db.get(MeetingSession, payload.get("sessionId"))
        if not session:
            raise HTTPException(404, "Meeting session not found")
        cfg = OrgConfig(db, org)
        if not cfg.ai_ready():
            raise HTTPException(400, "No AI provider configured")
        result = run_autonomous_standup(db, org, cfg, session)
        n.requires_action = False
        n.read = True
        db.commit()
        return {"ok": True, "result": result}
    if body.action == "dismiss":
        n.requires_action = False
        n.read = True
        db.commit()
        return {"ok": True}
    raise HTTPException(400, "Unknown action")


@router.post("/standup/trigger")
def trigger_standup(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    """Manually schedule a standup notification (dev / testing)."""
    _, org, membership = ctx
    require_onboarding_done(org)
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    from app.services.meetings import schedule_standup_session

    session = schedule_standup_session(db, org)
    push_notification(
        db,
        org.id,
        "standup",
        "Standup starting — you're offline",
        "Can we start without you? Approve in notifications to let the AI team run standup.",
        href="/meeting",
        requires_action=True,
        action_type="standup_start",
        action_payload={"sessionId": session.id},
    )
    return {"ok": True, "sessionId": session.id}


@router.post("/notifications/{notification_id}/read")
def notification_read(notification_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    mark_read(db, org.id, notification_id)
    return {"ok": True}
