"""Transcript → wake word → Maya speaks → TTS audio for meeting bot."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.models import Organization, User
from app.plugins.external_meeting.session_store import (
    append_transcript,
    is_host_speaker,
    recent_transcript_context,
)
from app.plugins.external_meeting.wake_word import detect_wake, llm_confirm_wake
from app.services.agents import add_meeting_line, run_meeting_turn
from app.services.meetings import create_tasks_from_actions
from app.services.org_config import OrgConfig, get_employee, list_employees
from app.services.voice import synthesize

logger = logging.getLogger(__name__)

SPEAK_COOLDOWN_SEC = 8
PROCESSING: set[str] = set()


async def process_transcript_chunk(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    session,
    host: User,
    *,
    speaker: str,
    text: str,
    is_host: bool = False,
    skip_wake: bool = False,
) -> dict:
    """Ingest one transcript line. Returns listen-only or speak payload for bot."""
    append_transcript(db, session, speaker=speaker, text=text, is_host=is_host)

    base = {
        "mode": "listen",
        "triggered": False,
        "speaker": speaker,
        "text": text,
    }

    if session.status != "active":
        return {**base, "reason": "session_ended"}

    if not is_host_speaker(session, host, speaker, is_host):
        return {**base, "reason": "not_host"}

    if session.id in PROCESSING:
        return {**base, "reason": "busy"}

    if session.last_spoke_at:
        elapsed = datetime.utcnow() - session.last_spoke_at
        if elapsed < timedelta(seconds=SPEAK_COOLDOWN_SEC):
            return {**base, "reason": "cooldown"}

    target, question = detect_wake(text)
    if not target and not skip_wake:
        return {**base, "reason": "no_wake_word"}

    if target and not skip_wake:
        if not llm_confirm_wake(cfg, speaker, text, target):
            return {**base, "reason": "wake_rejected"}

    invoke_text = question or text
    if skip_wake:
        target = target or "maya"

    PROCESSING.add(session.id)
    try:
        return await _speak_turn(db, org, cfg, session, host, invoke_text, target or "maya", speaker)
    finally:
        PROCESSING.discard(session.id)


async def _speak_turn(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    session,
    host: User,
    user_text: str,
    target: str,
    triggered_by: str,
) -> dict:
    if not cfg.ai_ready():
        return {"mode": "listen", "triggered": False, "reason": "ai_not_ready"}

    all_ids = [e.template_id for e in list_employees(db, org.id)]
    if target == "maya":
        participant_ids = ["maya"]
        max_speakers = 1
    else:
        participant_ids = all_ids
        max_speakers = 2

    context = recent_transcript_context(session)
    enriched = user_text
    if context:
        enriched = f"[Recent meeting context]\n{context}\n\n[Host asked]: {user_text}"

    add_meeting_line(
        db, org.id, "host", triggered_by, user_text, meeting_id=session.id
    )
    result = run_meeting_turn(
        db, org, cfg, enriched, participant_ids=participant_ids, max_speakers=max_speakers
    )

    created_tasks = create_tasks_from_actions(
        db, org.id, result.get("actions") or [], created_by=host.name or "Host"
    )

    replies: list[dict] = []
    for u in result.get("conversation") or []:
        emp = get_employee(db, org.id, u.get("id", ""))
        if not emp:
            continue
        add_meeting_line(
            db, org.id, emp.template_id, emp.name, u["text"], meeting_id=session.id
        )
        audio_url, tts_provider = await synthesize(
            u["text"], emp.voice, cfg, gender=emp.gender or "female"
        )
        replies.append(
            {
                "id": emp.template_id,
                "name": emp.name,
                "text": u["text"],
                "audio": audio_url,
                "ttsProvider": tts_provider,
            }
        )

    session.last_spoke_at = datetime.utcnow()
    db.commit()

    primary = replies[0] if replies else None
    return {
        "mode": "speak",
        "triggered": True,
        "target": target,
        "userText": user_text,
        "replies": replies,
        "speak": primary,
        "muteAfter": True,
        "confirmed": result.get("confirmed", False),
        "tasksCreated": created_tasks,
    }
