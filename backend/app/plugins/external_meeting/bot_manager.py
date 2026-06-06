"""Launch and supervise self-hosted meeting bots (no third-party vendors)."""

from __future__ import annotations

import asyncio
import logging
import threading
from typing import TYPE_CHECKING

from app.config import settings
from app.database import SessionLocal
from app.models import Organization, User
from app.plugins.external_meeting.google_meet_bot import GoogleMeetBot
from app.plugins.external_meeting.handler import process_transcript_chunk
from app.plugins.external_meeting.session_store import end_session, get_session, is_host_speaker
from app.plugins.external_meeting.zoom_bot import ZoomMeetBot
from app.services.org_config import OrgConfig

if TYPE_CHECKING:
    from app.plugins.external_meeting.models import ExternalMeetingSession

logger = logging.getLogger(__name__)

_RUNNING: dict[str, threading.Thread] = {}
_BOTS: dict[str, GoogleMeetBot | ZoomMeetBot] = {}


def schedule_meeting_bot(session_id: str) -> None:
    if session_id in _RUNNING and _RUNNING[session_id].is_alive():
        return
    thread = threading.Thread(
        target=lambda: asyncio.run(_run_bot(session_id)),
        name=f"maya-meet-{session_id[:8]}",
        daemon=True,
    )
    _RUNNING[session_id] = thread
    thread.start()


def stop_meeting_bot(session_id: str) -> None:
    bot = _BOTS.pop(session_id, None)
    if bot:
        bot.stop()


def _set_bot_status(db, session: ExternalMeetingSession, status: str, error: str | None = None):
    session.bot_status = status
    session.bot_error = (error or "")[:2000] or None
    db.commit()


async def _run_bot(session_id: str) -> None:
    db = SessionLocal()
    bot: GoogleMeetBot | ZoomMeetBot | None = None
    try:
        session = get_session(db, session_id)
        if not session or session.status != "active":
            return
        org = db.get(Organization, session.org_id)
        host = db.get(User, session.host_user_id)
        if not org or not host or not session.meeting_url:
            _set_bot_status(db, session, "failed", "Missing org, host, or meeting URL")
            return

        cfg = OrgConfig(db, org)
        _set_bot_status(db, session, "joining")

        async def on_caption(speaker: str, text: str, is_host_flag: bool) -> None:
            inner = SessionLocal()
            try:
                s = get_session(inner, session_id)
                o = inner.get(Organization, s.org_id) if s else None
                h = inner.get(User, s.host_user_id) if s else None
                if not s or not o or not h or s.status != "active":
                    return
                c = OrgConfig(inner, o)
                host_match = is_host_speaker(s, h, speaker, is_host_flag)
                result = await process_transcript_chunk(
                    inner,
                    o,
                    c,
                    s,
                    h,
                    speaker=speaker,
                    text=text,
                    is_host=host_match,
                )
                if result.get("mode") == "speak" and bot:
                    primary = result.get("speak") or {}
                    audio = primary.get("audio")
                    if audio:
                        await bot.speak(audio)
            finally:
                inner.close()

        async def on_joined() -> None:
            inner = SessionLocal()
            try:
                s = get_session(inner, session_id)
                if s:
                    _set_bot_status(inner, s, "in_meeting")
            finally:
                inner.close()

        display = settings.meet_bot_display_name
        platform = session.platform or "google_meet"
        if platform == "zoom":
            bot = ZoomMeetBot(session.meeting_url, display, on_caption=on_caption, on_joined=on_joined)
        else:
            bot = GoogleMeetBot(session.meeting_url, display, on_caption=on_caption, on_joined=on_joined)
        _BOTS[session_id] = bot

        await bot.run()
        s = get_session(db, session_id)
        if s and s.status == "active":
            end_session(db, s)
            _set_bot_status(db, s, "ended")
    except Exception as exc:
        logger.exception("Meeting bot failed session=%s", session_id)
        s = get_session(db, session_id)
        if s:
            _set_bot_status(db, s, "failed", str(exc))
    finally:
        _BOTS.pop(session_id, None)
        _RUNNING.pop(session_id, None)
        db.close()
