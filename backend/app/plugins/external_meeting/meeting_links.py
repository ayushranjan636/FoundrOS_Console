"""Extract and classify GMeet / Zoom links."""

from __future__ import annotations

import re

MEET_URL = re.compile(
    r"https?://(?:meet\.google\.com|[\w.-]+\.google\.com/meet)/[\w\-]+",
    re.I,
)
ZOOM_URL = re.compile(
    r"https?://(?:[\w.-]+\.)?zoom\.(?:us|com)/(?:j|wc/join)/[\d?=&\w\-]+",
    re.I,
)
TEAMS_URL = re.compile(r"https?://teams\.(?:microsoft\.com|live\.com)/[\w\-./?=&%]+", re.I)

JOIN_INTENT = re.compile(
    r"\b(?:join|enter|hop\s+into|get\s+on|connect\s+to|attend|be\s+in)\b"
    r".{0,80}\b(?:meet(?:ing)?|call|zoom|gmeet|google\s+meet|standup|sync)\b",
    re.I,
)
JOIN_NOW = re.compile(r"\b(?:now|right\s+now|immediately|asap)\b", re.I)
TIME_HINT = re.compile(
    r"\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?\b|\b(\d{1,2})\s*(?:pm|am)\b",
    re.I,
)


def extract_meeting_url(text: str) -> str | None:
    for pattern in (MEET_URL, ZOOM_URL, TEAMS_URL):
        m = pattern.search(text or "")
        if m:
            return m.group(0).rstrip(".,)")
    return None


def detect_platform(url: str) -> str:
    lower = (url or "").lower()
    if "meet.google" in lower or "google.com/meet" in lower:
        return "google_meet"
    if "zoom." in lower:
        return "zoom"
    if "teams." in lower:
        return "teams"
    return "simulate"


def is_join_command(text: str) -> bool:
    t = (text or "").strip()
    if not t:
        return False
    if extract_meeting_url(t):
        return bool(JOIN_INTENT.search(t) or JOIN_NOW.search(t) or re.search(r"\bmaya\b", t, re.I))
    if JOIN_INTENT.search(t):
        return True
    if re.search(r"\bjoin\b", t, re.I) and (TIME_HINT.search(t) or JOIN_NOW.search(t)):
        return True
    return False


def parse_time_hint(text: str) -> str | None:
    """Return 'now' or 'HH:MM' 24h hint for calendar lookup."""
    if JOIN_NOW.search(text or ""):
        return "now"
    m = TIME_HINT.search(text or "")
    if not m:
        return None
    hour = int(m.group(1) or m.group(4) or 0)
    minute = int(m.group(2) or 0)
    ampm = (m.group(3) or "").lower()
    if ampm.startswith("p") and hour < 12:
        hour += 12
    if ampm.startswith("a") and hour == 12:
        hour = 0
    if not ampm and hour <= 7:
        hour += 12
    return f"{hour:02d}:{minute:02d}"
