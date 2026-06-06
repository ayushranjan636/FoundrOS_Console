"""Deterministic email send for @kabir — bypasses LLM tool-calling (which often hallucinates)."""

from __future__ import annotations

import json
import re

from sqlalchemy.orm import Session

from app.models import Organization
from app.services.llm import complete
from app.services.org_config import OrgConfig
from app.services.platform_tokens import prefer_office_mail_provider
from app.services.tools import run_tool

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
SEND_WORDS = re.compile(
    r"\b(send|sent|mail|email|retry|resend|yes|please|confirm|proceed|go ahead|do it|again)\b",
    re.I,
)
POST_SEND = re.compile(r"send\s+(the\s+)?post|post\s+to", re.I)
FUTURE_SEND = re.compile(
    r"\b(once\s+done|when\s+(done|ready|finished)|tell\s+@\w+\s+to\s+send|tell\s+kabir|"
    r"notify\s+me\s+(or|and)|after\s+riya|when\s+riya|later)\b",
    re.I,
)
SEND_POST_NOW = re.compile(
    r"(?:@kabir\s+)?send\s+(?:the\s+)?post\s+(?:now\s+)?to|send\s+(?:the\s+)?post\s+to\s+\S+@",
    re.I,
)


def wants_send_post_now(user_text: str) -> bool:
    if FUTURE_SEND.search(user_text):
        return False
    return bool(SEND_POST_NOW.search(user_text))


def wants_deferred_send_post(user_text: str) -> bool:
    if not POST_SEND.search(user_text):
        return False
    return bool(FUTURE_SEND.search(user_text))


def _emails_in(text: str) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for m in EMAIL_RE.findall(text):
        key = m.lower()
        if key not in seen:
            seen.add(key)
            out.append(m)
    return out


def _pick_recipient(thread: str, user_text: str) -> str | None:
    """Prefer recipient mentioned in the current message, else the latest in thread."""
    current = _emails_in(user_text)
    if current:
        return current[-1]
    all_in_thread = _emails_in(thread)
    return all_in_thread[-1] if all_in_thread else None


def _wants_send_post(user_text: str) -> bool:
    """Immediate send only — never on 'once done tell kabir to send'."""
    return wants_send_post_now(user_text)


def _wants_send(user_text: str, thread: str) -> bool:
    if _wants_send_post(user_text):
        return False
    if SEND_WORDS.search(user_text):
        return True
    t = user_text.lower()
    if any(w in t for w in ("send mail", "send email", "sent mail", "retry", "resend", "please sent")):
        return True
    if thread and _emails_in(thread) and re.search(r"\b(yes|ok|okay|confirm|please|go ahead|do it|again)\b", t, re.I):
        return True
    return False


def _compose_email(cfg: OrgConfig, org: Organization, thread: str, to: str) -> tuple[str, str]:
    system = (
        "Write a short professional plain-text email. Return STRICT JSON only: "
        '{"subject":"...","body":"..."}. English only. No markdown.'
    )
    user = f"Thread context:\n{thread[-3000:]}\n\nRecipient: {to}\nWrite the email."
    raw, _ = complete(cfg, "openai", system, user, temperature=0.4, model="gpt-4o")
    m = re.search(r"\{[\s\S]*\}", raw)
    if m:
        try:
            data = json.loads(m.group())
            subj = str(data.get("subject") or "Message from your team").strip()
            body = str(data.get("body") or "").strip()
            if body:
                return subj, body
        except json.JSONDecodeError:
            pass
    return "Meeting follow-up", raw.strip()[:2000]


def try_kabir_send_post(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
    thread: str,
) -> str | None:
    """Send Riya's social post draft as email — never a generic message."""
    if not _wants_send_post(user_text):
        return None
    to = _pick_recipient(thread, user_text)
    if not to:
        return "Which email should I send the post to? (e.g. info@yourcompany.com)"
    from app.services.work_queue import _latest_social_draft

    draft = _latest_social_draft(db, org.id)
    if not draft:
        return None

    provider = prefer_office_mail_provider(db, org.id)
    if not provider:
        return "Connect Zoho Mail or Gmail in Settings → Integrations first."

    platform = json.loads(draft.meta_json or "{}").get("platform", "Launch")
    subject = f"{platform} post — {draft.title}"
    return run_tool(
        db,
        org,
        cfg,
        "Kabir",
        "send_email",
        {
            "to": to,
            "subject": subject,
            "body": draft.body or "",
            "created_by": user_name,
        },
        ai_employee_id="kabir",
    )


def try_kabir_deferred_post_ack(user_text: str, thread: str) -> str | None:
    """Acknowledge future send without sending."""
    if not FUTURE_SEND.search(user_text) or not POST_SEND.search(user_text):
        return None
    to = _pick_recipient(thread, user_text)
    if not to:
        return "Noted — I'll send the post once Riya's draft is ready. Which email address?"
    return f"Noted — I'll email the post to {to} automatically once Riya's draft is ready. No email sent yet."


def try_kabir_email(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
    thread: str,
) -> str | None:
    """Return a factual English reply if this turn should send email, else None."""
    deferred = try_kabir_deferred_post_ack(user_text, thread)
    if deferred:
        return deferred

    post_result = try_kabir_send_post(db, org, cfg, user_name, user_text, thread)
    if post_result is not None:
        return post_result
    if _wants_send_post(user_text):
        return None

    # Don't fire generic email on post-related threads
    if POST_SEND.search(user_text) or FUTURE_SEND.search(user_text):
        return None

    if not _wants_send(user_text, thread):
        return None

    to = _pick_recipient(thread, user_text)
    if not to:
        return (
            "I can send email once you give me the recipient address "
            "(e.g. partner@company.com). Which address should I use?"
        )

    provider = prefer_office_mail_provider(db, org.id)
    if not provider:
        return (
            "Zoho Mail is not connected. Go to Settings → Integrations → Zoho Mail, "
            "click Disconnect, then Connect again and approve permissions."
        )

    subject, body = _compose_email(cfg, org, thread, to)
    result = run_tool(
        db,
        org,
        cfg,
        "Kabir",
        "send_email",
        {"to": to, "subject": subject, "body": body, "created_by": user_name},
        ai_employee_id="kabir",
    )
    return result
