"""Community channel — multi-participant chat with @mentions."""

from __future__ import annotations

import json
import re

from sqlalchemy.orm import Session

from app.models import CommunityMessage, OrgAIEmployee, Organization, OrgMember, User, uid
from app.services.agents import parse_json_object
from app.services.llm import complete
from app.services.meetings import create_tasks_from_actions
from app.services.org_config import OrgConfig, list_employees
from app.services.tools import log_activity

MENTION_RE = re.compile(r"@([\w.-]+)", re.IGNORECASE)
BROADCAST = {"everyone", "all", "team", "channel"}


def list_participants(db: Session, org_id: str) -> list[dict]:
    people: list[dict] = []
    members = db.query(OrgMember).filter(OrgMember.org_id == org_id).all()
    for m in members:
        u = db.get(User, m.user_id)
        if u:
            people.append({
                "id": u.id,
                "type": "user",
                "name": u.name,
                "handle": _handle(u.name),
                "role": m.role,
                "avatar": None,
            })
    for e in list_employees(db, org_id):
        people.append({
            "id": e.template_id,
            "type": "ai",
            "name": e.name,
            "handle": _handle(e.name),
            "role": e.role,
            "avatar": e.avatar,
            "color": e.color,
            "isManager": e.is_manager,
        })
    return people


def _handle(name: str) -> str:
    return re.sub(r"[^a-z0-9]", "", name.split()[0].lower()) if name else "user"


def parse_mention_tokens(text: str) -> list[str]:
    return [m.lower() for m in MENTION_RE.findall(text)]


def resolve_responders(
    tokens: list[str],
    employees: list[OrgAIEmployee],
    default_all: bool = True,
) -> list[OrgAIEmployee]:
    if any(t in BROADCAST for t in tokens):
        return employees
    if not tokens:
        return employees if default_all else employees[: min(4, len(employees))]

    matched: list[OrgAIEmployee] = []
    seen: set[str] = set()
    for tok in tokens:
        for e in employees:
            if e.template_id in seen:
                continue
            first = e.name.split()[0].lower() if e.name else ""
            handle = _handle(e.name)
            full = e.name.lower().replace(" ", "")
            if tok in (first, handle, full, e.template_id.lower()):
                matched.append(e)
                seen.add(e.template_id)
    return matched if matched else (employees if default_all else employees[: min(4, len(employees))])


def recent_context(db: Session, org_id: str, limit: int = 24) -> str:
    rows = (
        db.query(CommunityMessage)
        .filter(CommunityMessage.org_id == org_id)
        .order_by(CommunityMessage.created_at.desc())
        .limit(limit)
        .all()
    )
    rows.reverse()
    return "\n".join(f"{r.author_name}: {r.content}" for r in rows)


def save_message(
    db: Session,
    org_id: str,
    author_type: str,
    author_id: str,
    author_name: str,
    content: str,
    author_avatar: str | None = None,
    mentions: list[dict] | None = None,
) -> CommunityMessage:
    msg = CommunityMessage(
        id=uid(),
        org_id=org_id,
        author_type=author_type,
        author_id=author_id,
        author_name=author_name,
        author_avatar=author_avatar,
        content=content,
        mentions_json=json.dumps(mentions or []),
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    return msg


def message_dict(m: CommunityMessage) -> dict:
    mentions = []
    try:
        mentions = json.loads(m.mentions_json or "[]")
    except json.JSONDecodeError:
        pass
    return {
        "id": m.id,
        "authorType": m.author_type,
        "authorId": m.author_id,
        "authorName": m.author_name,
        "authorAvatar": m.author_avatar,
        "content": m.content,
        "mentions": mentions,
        "ts": m.created_at.isoformat(),
    }


def get_history(db: Session, org_id: str, limit: int = 80, after_id: str | None = None) -> list[dict]:
    q = db.query(CommunityMessage).filter(CommunityMessage.org_id == org_id)
    if after_id:
        ref = db.get(CommunityMessage, after_id)
        if ref:
            q = q.filter(CommunityMessage.created_at > ref.created_at)
    rows = q.order_by(CommunityMessage.created_at.asc()).limit(limit).all()
    if not after_id:
        rows = (
            db.query(CommunityMessage)
            .filter(CommunityMessage.org_id == org_id)
            .order_by(CommunityMessage.created_at.desc())
            .limit(limit)
            .all()
        )
        rows.reverse()
    return [message_dict(r) for r in rows]


def run_community_post(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
) -> dict:
    employees = list_employees(db, org.id)
    if not employees:
        raise ValueError("No AI team configured.")

    tokens = parse_mention_tokens(user_text)
    responders = resolve_responders(tokens, employees)
    max_replies = min(len(responders), 10)
    responders = responders[:max_replies]

    roster = "\n".join(f"{e.template_id} = {e.name} ({e.role})" for e in employees)
    tagged = ", ".join(e.name for e in responders)
    prior = recent_context(db, org.id)
    company = org.company_context or org.description or org.what_we_do or org.name

    system = f"""You are moderating the #community channel for {org.name} — a group space where the founder, human teammates, and AI employees all talk together.

COMPANY:
{company[:2000]}

FULL ROSTER (use exact template_id in JSON):
{roster}

WHO MUST REPLY THIS TURN: {tagged}

RULES:
- This is a public community thread — everyone sees all messages.
- Each listed teammate writes ONE reply (1-3 sentences), in character.
- Teammates respond to the founder AND to each other — debate, build on ideas, disagree politely.
- If @everyone/@all/@team was used, all listed people must participate.
- Reference @mentions naturally when relevant.
- Manager coordinates but does not dominate.

Return STRICT JSON only:
{{"conversation": [{{"id": "<template_id>", "text": "<reply>"}}], "actions": [{{"type": "task", "title": "...", "assigneeId": "<template_id>", "priority": "medium"}}]}}"""

    user = f"{('Recent thread:\\n' + prior + '\\n\\n') if prior else ''}{user_name} posted: \"{user_text}\""
    manager = next((e for e in employees if e.is_manager), employees[0])
    raw, _ = complete(cfg, manager.provider, system, user, temperature=0.92, model=cfg.model_for_employee(manager))
    parsed = parse_json_object(raw)
    allowed = {e.template_id for e in responders}
    conversation = [
        {"id": u["id"], "text": u["text"], "name": next((e.name for e in employees if e.template_id == u["id"]), u["id"]), "avatar": next((e.avatar for e in employees if e.template_id == u["id"]), None)}
        for u in parsed.get("conversation", [])
        if u.get("id") in allowed and u.get("text")
    ]
    if not conversation:
        conversation = [{"id": manager.template_id, "text": "Thanks for sharing — team, any thoughts?", "name": manager.name, "avatar": manager.avatar}]

    replies = []
    for c in conversation:
        emp = next((e for e in employees if e.template_id == c["id"]), None)
        msg = save_message(
            db,
            org.id,
            "ai",
            c["id"],
            c.get("name") or (emp.name if emp else c["id"]),
            c["text"],
            author_avatar=c.get("avatar") or (emp.avatar if emp else None),
        )
        replies.append(message_dict(msg))
        log_activity(db, org.id, "community", c.get("name", c["id"]), c["text"], user_name)

    tasks = create_tasks_from_actions(db, org.id, parsed.get("actions") or [])
    return {"replies": replies, "tasksCreated": tasks, "responders": [e.name for e in responders]}
