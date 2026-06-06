"""External meeting session CRUD and transcript buffer."""

from __future__ import annotations

import json
import secrets
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import User
from app.plugins.external_meeting.models import ExternalMeetingSession


def create_session(
    db: Session,
    org_id: str,
    host: User,
    *,
    meeting_url: str | None = None,
    platform: str = "simulate",
    host_speaker_label: str | None = None,
) -> ExternalMeetingSession:
    label = (host_speaker_label or host.name or "Host").strip()[:128]
    session = ExternalMeetingSession(
        org_id=org_id,
        host_user_id=host.id,
        meeting_url=(meeting_url or "").strip()[:1024] or None,
        platform=platform,
        host_speaker_label=label,
        bot_token=secrets.token_urlsafe(32),
        status="active",
    )
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def get_session(db: Session, session_id: str, org_id: str | None = None) -> ExternalMeetingSession | None:
    q = db.query(ExternalMeetingSession).filter(ExternalMeetingSession.id == session_id)
    if org_id:
        q = q.filter(ExternalMeetingSession.org_id == org_id)
    return q.first()


def get_session_by_bot_token(db: Session, bot_token: str) -> ExternalMeetingSession | None:
    return (
        db.query(ExternalMeetingSession)
        .filter(ExternalMeetingSession.bot_token == bot_token, ExternalMeetingSession.status == "active")
        .first()
    )


def append_transcript(
    db: Session,
    session: ExternalMeetingSession,
    *,
    speaker: str,
    text: str,
    is_host: bool = False,
) -> list[dict]:
    lines = json.loads(session.transcript_json or "[]")
    entry = {
        "speaker": speaker[:128],
        "text": text.strip(),
        "is_host": is_host,
        "at": datetime.utcnow().isoformat(),
    }
    lines.append(entry)
    session.transcript_json = json.dumps(lines[-500:])
    db.commit()
    return lines


def recent_transcript_context(session: ExternalMeetingSession, limit: int = 12) -> str:
    lines = json.loads(session.transcript_json or "[]")
    parts = []
    for row in lines[-limit:]:
        parts.append(f"{row.get('speaker', '?')}: {row.get('text', '')}")
    return "\n".join(parts)


def end_session(db: Session, session: ExternalMeetingSession) -> ExternalMeetingSession:
    session.status = "ended"
    session.ended_at = datetime.utcnow()
    db.commit()
    return session


def is_host_speaker(session: ExternalMeetingSession, host: User, speaker: str, is_host_flag: bool) -> bool:
    if is_host_flag:
        return True
    speaker_l = speaker.strip().lower()
    host_label = (session.host_speaker_label or "").strip().lower()
    host_name = (host.name or "").strip().lower()
    return speaker_l in {host_label, host_name, "host", "you", "founder"} or (
        host_name and host_name in speaker_l
    )
