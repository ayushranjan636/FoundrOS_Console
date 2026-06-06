"""Resolve 'join my 3pm meet' → Google Calendar video link."""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy.orm import Session

from app.plugins.external_meeting.meeting_links import ZOOM_URL, MEET_URL, TEAMS_URL
from app.services.google_workspace import google_connected
from app.services.google_oauth import get_google_credentials

logger = logging.getLogger(__name__)
TZ = ZoneInfo("Asia/Kolkata")


def _link_from_event(event: dict) -> str | None:
    if event.get("hangoutLink"):
        return event["hangoutLink"]
    conf = event.get("conferenceData") or {}
    for ep in conf.get("entryPoints") or []:
        if ep.get("entryPointType") == "video" and ep.get("uri"):
            return ep["uri"]
    blob = " ".join(
        filter(
            None,
            [
                event.get("description") or "",
                event.get("location") or "",
                event.get("htmlLink") or "",
            ],
        )
    )
    for pattern in (MEET_URL, ZOOM_URL, TEAMS_URL):
        m = pattern.search(blob)
        if m:
            return m.group(0)
    return None


def _window_for_hint(hint: str | None, now: datetime) -> tuple[datetime, datetime]:
    if hint == "now" or not hint:
        return now - timedelta(minutes=5), now + timedelta(hours=3)
    try:
        h, m = hint.split(":")
        target = now.replace(hour=int(h), minute=int(m), second=0, microsecond=0)
    except ValueError:
        return now - timedelta(minutes=5), now + timedelta(hours=3)
    if target < now - timedelta(hours=2):
        target += timedelta(days=1)
    return target - timedelta(minutes=20), target + timedelta(minutes=20)


def resolve_meeting_from_calendar(
    db: Session,
    org_id: str,
    *,
    time_hint: str | None = None,
    query: str | None = None,
) -> dict | None:
    """Return {url, title, start, platform} or None."""
    if not google_connected(db, org_id):
        return None
    creds = get_google_credentials(db, org_id)
    if not creds:
        return None

    now = datetime.now(TZ)
    time_min, time_max = _window_for_hint(time_hint, now)
    params = {
        "timeMin": time_min.isoformat(),
        "timeMax": time_max.isoformat(),
        "singleEvents": "true",
        "orderBy": "startTime",
        "maxResults": 15,
    }
    if query:
        params["q"] = query[:200]

    headers = {"Authorization": f"Bearer {creds['access_token']}"}
    try:
        with httpx.Client(timeout=20.0) as client:
            res = client.get(
                "https://www.googleapis.com/calendar/v3/calendars/primary/events",
                params=params,
                headers=headers,
            )
        if res.status_code != 200:
            logger.warning("Calendar API %s: %s", res.status_code, res.text[:200])
            return None
        events = res.json().get("items") or []
    except Exception as exc:
        logger.warning("Calendar lookup failed: %s", exc)
        return None

    candidates: list[tuple[datetime, dict, str]] = []
    for ev in events:
        link = _link_from_event(ev)
        if not link:
            continue
        start_raw = (ev.get("start") or {}).get("dateTime") or (ev.get("start") or {}).get("date")
        try:
            start = datetime.fromisoformat(start_raw.replace("Z", "+00:00")).astimezone(TZ)
        except Exception:
            start = now
        candidates.append((start, ev, link))

    if not candidates:
        return None

    if time_hint and time_hint != "now":
        try:
            h, m = map(int, time_hint.split(":"))
            target = now.replace(hour=h, minute=m, second=0, microsecond=0)
            if target < now - timedelta(hours=2):
                target += timedelta(days=1)
            candidates.sort(key=lambda c: abs((c[0] - target).total_seconds()))
        except ValueError:
            candidates.sort(key=lambda c: c[0])
    else:
        candidates.sort(key=lambda c: abs((c[0] - now).total_seconds()))

    start, ev, link = candidates[0]
    from app.plugins.external_meeting.meeting_links import detect_platform

    return {
        "url": link,
        "title": ev.get("summary") or "Meeting",
        "start": start.isoformat(),
        "platform": detect_platform(link),
    }
