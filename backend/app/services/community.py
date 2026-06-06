"""Community channel — multi-participant chat with @mentions."""

from __future__ import annotations

import json
import re

from sqlalchemy.orm import Session

from app.models import CommunityMessage, OrgAIEmployee, Organization, OrgMember, User, uid
from app.services.agents import parse_json_object
from app.services.llm import complete
from app.services.kabir_email import try_kabir_email
from app.services.company_profile import company_profile_for_ai
from app.services.tara_strategy import try_tara_strategy
from app.services.veer_leads import try_veer_leads
from app.services.org_config import OrgConfig, list_employees
from app.services.google_oauth import google_status
from app.services.platform_tokens import prefer_office_mail_provider
from app.services.tools import log_activity, run_agent_simple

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


KABIR_SUFFIX = """You are replying in the #community channel (everyone can read this). Reply in English only.

CRITICAL — email rules:
- NEVER say you sent an email unless you call send_email or school_outreach in this turn.
- To email a known address (e.g. colleague@company.com), use send_email with to, subject, body.
- For school/institution outreach, use school_outreach.
- After a tool runs, quote the exact from/to addresses from the tool result.
- If mail is not connected, tell the founder to go to Settings → Integrations → Zoho Mail → Disconnect → Connect again."""

VEER_SUFFIX = """You are replying in #community. Reply in English only.

CRITICAL — lead list rules:
- When asked to find leads/prospects, use create_leads_sheet (city, count, segment).
- NEVER claim you created a sheet unless create_leads_sheet ran in this turn.
- After the tool runs, share the Google Sheet link from the tool result.
- If Google is not connected, tell the founder to connect Google Account in Settings → Integrations."""

TARA_SUFFIX = """You are replying in #community. Reply in English only.

CRITICAL — strategy doc rules:
- When asked for a marketing/market strategy or plan, use create_marketing_doc with title and full body.
- NEVER claim you created a Google Doc unless create_marketing_doc ran in this turn.
- After the tool runs, share the Doc link and mention the draft saved for review.
- If Google is not connected, tell the founder to connect Google Account in Settings → Integrations."""

TOOL_AGENTS = frozenset({"kabir", "veer", "tara", "riya", "maya"})
LLM_BLOCK = frozenset({"kabir", "veer", "tara", "riya", "maya"})


def run_community_post(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_name: str,
    user_text: str,
    *,
    background_tasks=None,
) -> dict:
    from app.services.work_queue import _run_job_safe, detect_work_jobs, job_ack
    from app.services.agent_coordinator import try_kabir_status, try_maya_reply, try_riya_reply

    employees = list_employees(db, org.id)
    if not employees:
        raise ValueError("No AI team configured.")

    tokens = parse_mention_tokens(user_text)
    responders = resolve_responders(tokens, employees)
    max_replies = min(len(responders), 10)
    responders = responders[:max_replies]
    responder_ids = [e.template_id for e in responders]
    prior = recent_context(db, org.id)

    replies: list[dict] = []
    working_agents: list[str] = []
    queued_assignees: set[str] = set()
    skip_llm: set[str] = set()
    answered: set[str] = set()

    if background_tasks:
        queued_jobs = detect_work_jobs(db, org.id, user_name, user_text, tokens, responder_ids, thread=prior)
        for job in queued_jobs:
            emp = next((e for e in employees if e.template_id == job.assignee_id), None)
            ack = job_ack(job, org)
            msg = save_message(
                db,
                org.id,
                "ai",
                job.assignee_id,
                emp.name if emp else job.assignee_id.title(),
                ack,
                author_avatar=emp.avatar if emp else None,
            )
            replies.append(message_dict(msg))
            log_activity(db, org.id, "community", emp.name if emp else job.assignee_id, ack, user_name)
            background_tasks.add_task(_run_job_safe, job.id)
            working_agents.append(job.assignee_id)
            queued_assignees.add(job.assignee_id)
            if job.job_type == "social_post":
                skip_llm.update({"riya", "tara", "maya"})
            meta = json.loads(job.meta_json or "{}")
            skip_llm.update(meta.get("collaborators", []))

    # Factual status / retry replies before LLM
    for emp in responders:
        if emp.template_id in queued_assignees or emp.template_id in answered:
            continue
        direct: str | None = None
        if emp.template_id == "riya":
            direct = try_riya_reply(
                db, org, cfg, user_name, user_text, prior,
                background_tasks=background_tasks, tokens=tokens,
            )
        elif emp.template_id == "maya":
            direct = try_maya_reply(db, org, user_name, user_text)
        elif emp.template_id == "kabir":
            direct = try_kabir_status(db, org, user_name, user_text)
        if direct:
            msg = save_message(db, org.id, "ai", emp.template_id, emp.name, direct, author_avatar=emp.avatar)
            replies.append(message_dict(msg))
            log_activity(db, org.id, "community", emp.name, direct, user_name)
            answered.add(emp.template_id)
            skip_llm.add(emp.template_id)

    tool_responders = [
        e for e in responders
        if e.template_id in TOOL_AGENTS
        and e.template_id not in queued_assignees
        and e.template_id not in answered
        and e.template_id not in skip_llm
    ]
    llm_responders = [
        e for e in responders
        if e.template_id not in LLM_BLOCK and e.template_id not in skip_llm
    ]

    for emp in tool_responders:
        prior = recent_context(db, org.id)
        task = f"{('Recent thread:\\n' + prior + '\\n\\n') if prior else ''}{user_name}: {user_text}"

        if emp.template_id == "kabir":
            direct = try_kabir_email(db, org, cfg, user_name, user_text, prior)
            if direct:
                reply_text = direct
            else:
                mail = prefer_office_mail_provider(db, org.id)
                mail_note = (
                    f"\n\n[System: {mail} is connected. Use send_email tool to send. Reply in English only.]"
                    if mail
                    else "\n\n[System: NO mail connected. Reply in English — tell founder to reconnect Zoho Mail.]"
                )
                reply_text = run_agent_simple(db, org, cfg, emp, task, KABIR_SUFFIX + mail_note)
        elif emp.template_id == "veer":
            direct = try_veer_leads(db, org, cfg, user_name, user_text, prior)
            if direct:
                reply_text = direct
            else:
                gs = google_status(db, org.id)
                gs_note = (
                    "\n\n[System: Google Account connected — use create_leads_sheet for lead lists.]"
                    if gs.get("connected")
                    else "\n\n[System: Google NOT connected — tell founder to connect in Settings → Integrations.]"
                )
                reply_text = run_agent_simple(db, org, cfg, emp, task, VEER_SUFFIX + gs_note)
        elif emp.template_id == "tara":
            direct = try_tara_strategy(db, org, cfg, user_name, user_text, prior)
            if direct:
                reply_text = direct
            else:
                gs = google_status(db, org.id)
                gs_note = (
                    "\n\n[System: Google Account connected — use create_marketing_doc for strategy docs.]"
                    if gs.get("connected")
                    else "\n\n[System: Google NOT connected — tell founder to connect in Settings → Integrations.]"
                )
                reply_text = run_agent_simple(db, org, cfg, emp, task, TARA_SUFFIX + gs_note)
        elif emp.template_id == "riya":
            reply_text = (
                "Tag me with @Riya create a post about … and I'll draft it with Tara's guidance "
                "and Maya's review. Reply in English only."
            )
        elif emp.template_id == "maya":
            reply_text = (
                "I review drafts after Riya finishes. Ask about feedback on a specific post "
                "or wait for my review message in this channel."
            )
        else:
            mail = prefer_office_mail_provider(db, org.id)
            mail_note = (
                f"\n\n[System: {mail} is connected and ready to send.]"
                if mail
                else "\n\n[System: NO mail account connected.]"
            )
            reply_text = run_agent_simple(db, org, cfg, emp, task, mail_note)
        msg = save_message(
            db,
            org.id,
            "ai",
            emp.template_id,
            emp.name,
            reply_text,
            author_avatar=emp.avatar,
        )
        replies.append(message_dict(msg))
        log_activity(db, org.id, "community", emp.name, reply_text, user_name)

    if not llm_responders:
        return {"replies": replies, "tasksCreated": [], "responders": [e.name for e in responders], "workingAgents": working_agents}

    roster = "\n".join(f"{e.template_id} = {e.name} ({e.role})" for e in employees)
    tagged = ", ".join(e.name for e in llm_responders)
    prior = recent_context(db, org.id)
    company = company_profile_for_ai(org, max_chars=2500)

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
- NEVER claim you sent emails, created posts, Sheets/Docs, or completed external actions without real tools running.
- If a teammate is actively working on a queued task, do NOT say it's done — they will post when finished.
- Reply in English only — never Hindi or other languages.
- Do NOT create tasks — real work is tracked automatically.

Return STRICT JSON only:
{{"conversation": [{{"id": "<template_id>", "text": "<reply>"}}]}}"""

    user = f"{('Recent thread:\\n' + prior + '\\n\\n') if prior else ''}{user_name} posted: \"{user_text}\""
    manager = next((e for e in employees if e.is_manager), employees[0])
    raw, _ = complete(cfg, manager.provider, system, user, temperature=0.92, model=cfg.model_for_employee(manager))
    parsed = parse_json_object(raw)
    allowed = {e.template_id for e in llm_responders}
    conversation = [
        {"id": u["id"], "text": u["text"], "name": next((e.name for e in employees if e.template_id == u["id"]), u["id"]), "avatar": next((e.avatar for e in employees if e.template_id == u["id"]), None)}
        for u in parsed.get("conversation", [])
        if u.get("id") in allowed and u.get("text")
    ]
    if not conversation and llm_responders:
        mgr = next((e for e in llm_responders if e.is_manager), llm_responders[0])
        conversation = [{"id": mgr.template_id, "text": "Thanks for sharing — team, any thoughts?", "name": mgr.name, "avatar": mgr.avatar}]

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

    return {"replies": replies, "tasksCreated": [], "responders": [e.name for e in responders], "workingAgents": working_agents}
