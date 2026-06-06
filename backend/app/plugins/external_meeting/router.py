"""HTTP routes for external meeting bot (Tier 2 — wake-word speak)."""

from __future__ import annotations

import json

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import get_org_context, require_onboarding_done
from app.plugins.external_meeting.handler import process_transcript_chunk
from app.plugins.external_meeting.session_store import (
    create_session,
    end_session,
    get_session,
    get_session_by_bot_token,
)
from app.services.org_config import OrgConfig

router = APIRouter(prefix="/plugins/external-meeting", tags=["external-meeting"])


def _cfg(db: Session, org) -> OrgConfig:
    return OrgConfig(db, org)


class CreateSessionIn(BaseModel):
    meetingUrl: str | None = None
    platform: str = Field(default="simulate", pattern="^(simulate|google_meet|zoom|teams)$")
    hostSpeakerLabel: str | None = None


class TranscriptIn(BaseModel):
    speaker: str
    text: str
    isHost: bool = False


class SimulateIn(BaseModel):
    sessionId: str
    speaker: str
    text: str
    isHost: bool = True
    forceSpeak: bool = False


def _session_out(session) -> dict:
    lines = json.loads(session.transcript_json or "[]")
    return {
        "id": session.id,
        "status": session.status,
        "botStatus": getattr(session, "bot_status", None) or "pending",
        "botError": getattr(session, "bot_error", None),
        "platform": session.platform,
        "meetingUrl": session.meeting_url,
        "hostSpeakerLabel": session.host_speaker_label,
        "botToken": session.bot_token,
        "transcript": lines,
        "lineCount": len(lines),
        "createdAt": session.created_at.isoformat() if session.created_at else None,
        "endedAt": session.ended_at.isoformat() if session.ended_at else None,
    }


@router.get("/status")
def plugin_status():
    return {
        "plugin": "external_meeting",
        "enabled": settings.external_meeting_enabled,
        "tier": 2,
        "selfHosted": True,
        "wakeWords": ["maya", "all"],
        "hostOnlySpeak": True,
        "platforms": ["google_meet", "zoom"],
    }


@router.post("/sessions")
def start_session(body: CreateSessionIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, _ = ctx
    require_onboarding_done(org)
    session = create_session(
        db,
        org.id,
        user,
        meeting_url=body.meetingUrl,
        platform=body.platform,
        host_speaker_label=body.hostSpeakerLabel,
    )
    from app.plugins.external_meeting.bot_manager import schedule_meeting_bot

    if body.meetingUrl and body.platform in ("google_meet", "zoom"):
        session.bot_status = "joining"
        db.commit()
        schedule_meeting_bot(session.id)
    return _session_out(session)


@router.get("/sessions/{session_id}")
def get_session_detail(session_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    session = get_session(db, session_id, org.id)
    if not session:
        raise HTTPException(404, "Session not found.")
    return _session_out(session)


@router.post("/sessions/{session_id}/end")
def end_session_route(session_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    session = get_session(db, session_id, org.id)
    if not session:
        raise HTTPException(404, "Session not found.")
    from app.plugins.external_meeting.bot_manager import stop_meeting_bot

    stop_meeting_bot(session_id)
    end_session(db, session)
    session.bot_status = "ended"
    db.commit()
    return _session_out(session)


@router.post("/sessions/{session_id}/transcript")
async def ingest_transcript_user(
    session_id: str,
    body: TranscriptIn,
    ctx=Depends(get_org_context),
    db: Session = Depends(get_db),
):
    """Founder-side transcript push (testing / manual relay)."""
    user, org, _ = ctx
    require_onboarding_done(org)
    session = get_session(db, session_id, org.id)
    if not session:
        raise HTTPException(404, "Session not found.")
    if session.status != "active":
        raise HTTPException(400, "Session has ended.")
    cfg = _cfg(db, org)
    return await process_transcript_chunk(
        db,
        org,
        cfg,
        session,
        user,
        speaker=body.speaker,
        text=body.text,
        is_host=body.isHost,
    )


@router.post("/bot/transcript")
async def ingest_transcript_bot(
    body: TranscriptIn,
    x_bot_token: str = Header(..., alias="X-Bot-Token"),
    db: Session = Depends(get_db),
):
    """Meeting bot vendor pushes live captions here (Recall.ai, etc.)."""
    session = get_session_by_bot_token(db, x_bot_token)
    if not session:
        raise HTTPException(401, "Invalid bot token.")
    from app.models import Organization, User

    org = db.get(Organization, session.org_id)
    host = db.get(User, session.host_user_id)
    if not org or not host:
        raise HTTPException(404, "Session org/host missing.")
    cfg = OrgConfig(db, org)
    return await process_transcript_chunk(
        db,
        org,
        cfg,
        session,
        host,
        speaker=body.speaker,
        text=body.text,
        is_host=body.isHost,
    )


@router.post("/simulate")
async def simulate_wake(body: SimulateIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    """Dev harness — send a line as host and see if Maya speaks."""
    user, org, _ = ctx
    require_onboarding_done(org)
    session = get_session(db, body.sessionId, org.id)
    if not session:
        raise HTTPException(404, "Session not found.")
    cfg = _cfg(db, org)
    return await process_transcript_chunk(
        db,
        org,
        cfg,
        session,
        user,
        speaker=body.speaker or user.name or "Host",
        text=body.text,
        is_host=body.isHost,
        skip_wake=body.forceSpeak,
    )
