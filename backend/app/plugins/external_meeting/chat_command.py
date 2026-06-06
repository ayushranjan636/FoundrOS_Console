"""Maya chat: 'join my 3pm meet' / 'join now https://meet.google.com/…'."""

from __future__ import annotations

import logging

from sqlalchemy.orm import Session

from app.config import settings
from app.models import Organization, User
from app.plugins.external_meeting.bot_manager import schedule_meeting_bot
from app.plugins.external_meeting.calendar_resolver import resolve_meeting_from_calendar
from app.plugins.external_meeting.meeting_links import (
    detect_platform,
    extract_meeting_url,
    is_join_command,
    parse_time_hint,
)
from app.plugins.external_meeting.session_store import create_session
from app.plugins.external_meeting.models import ExternalMeetingSession
from app.services.google_workspace import google_connected
from app.services.notifications import push_notification
from app.services.org_config import OrgConfig

logger = logging.getLogger(__name__)


def try_maya_join_command(
    db: Session,
    org: Organization,
    user: User,
    cfg: OrgConfig,
    text: str,
) -> str | None:
    """Intercept Maya chat — start self-hosted bot when user asks to join a meeting."""
    if not settings.external_meeting_enabled:
        return None
    if not is_join_command(text):
        return None

    active = (
        db.query(ExternalMeetingSession)
        .filter(
            ExternalMeetingSession.org_id == org.id,
            ExternalMeetingSession.host_user_id == user.id,
            ExternalMeetingSession.status == "active",
        )
        .first()
    )
    if active and active.bot_status in ("joining", "in_meeting"):
        return (
            f"I'm already in your meeting ({active.meeting_url or 'active session'}). "
            f"Say when to leave, or I'll keep listening until the call ends."
        )

    url = extract_meeting_url(text)
    title = "Meeting"
    platform = detect_platform(url) if url else "google_meet"
    time_hint = parse_time_hint(text)

    if not url:
        cal = resolve_meeting_from_calendar(db, org.id, time_hint=time_hint or "now")
        if cal:
            url = cal["url"]
            title = cal.get("title") or title
            platform = cal.get("platform") or platform
        elif not google_connected(db, org.id):
            return (
                "To join by time (e.g. \"join my 3pm meet\"), connect Google Calendar in "
                "Settings → Integrations, or paste the full GMeet/Zoom link."
            )
        else:
            when = time_hint or "now"
            return (
                f"I checked your calendar for {when} but didn't find a video link. "
                "Paste the meet link directly: \"Join now https://meet.google.com/abc-defg-hij\""
            )

    if platform not in ("google_meet", "zoom"):
        return (
            f"I found a {platform} link — right now I auto-join Google Meet and Zoom. "
            "Paste a meet.google.com or zoom.us link."
        )

    session = create_session(
        db,
        org.id,
        user,
        meeting_url=url,
        platform=platform,
        host_speaker_label=user.name or "Host",
    )
    session.bot_status = "joining"
    db.commit()

    schedule_meeting_bot(session.id)

    push_notification(
        db,
        org.id,
        kind="meeting",
        title="Maya joining meeting",
        body=f"Joining {title} — I'll listen and speak when you say \"Maya\" or \"all\".",
        href="/meeting/external",
        user_id=user.id,
    )

    when_note = ""
    if time_hint and time_hint != "now":
        when_note = f" (your {time_hint} calendar slot: {title})"
    elif title != "Meeting":
        when_note = f" ({title})"

    return (
        f"On it{when_note} — joining {platform.replace('_', ' ')} now as Maya (FoundrOS AI).\n\n"
        f"• I'll listen silently and take notes\n"
        f"• Say \"Maya, …\" for me alone, or \"All, …\" for the team\n"
        f"• Only you (host) can trigger me to speak\n\n"
        f"Link: {url}\n\n"
        "Tip: turn on live captions in the meeting so I can hear everyone."
    )


def register_chat_hooks() -> None:
    from app.plugins import register_maya_chat_hook

    register_maya_chat_hook(try_maya_join_command)
