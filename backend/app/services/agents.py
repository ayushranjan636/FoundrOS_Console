import json
import re

from sqlalchemy.orm import Session

from app.models import MeetingLine, OrgAIEmployee, Organization
from app.services.company_profile import company_profile_for_ai
from app.services.llm import complete
from app.services.org_config import OrgConfig, get_employee, list_employees, resolve_prompt
from app.services.tools import log_activity, run_agent_simple


def recent_meeting_context(db: Session, org_id: str, limit: int = 14) -> str:
    lines = (
        db.query(MeetingLine)
        .filter(MeetingLine.org_id == org_id)
        .order_by(MeetingLine.id.desc())
        .limit(limit)
        .all()
    )
    lines.reverse()
    return "\n".join(f"{l.speaker_name}: {l.content}" for l in lines)


def handle_message(db: Session, org: Organization, cfg: OrgConfig, message: str) -> str:
    employees = list_employees(db, org.id)
    manager = next((e for e in employees if e.is_manager), employees[0] if employees else None)
    if not manager:
        raise ValueError("No AI team configured. Complete onboarding.")
    log_activity(db, org.id, "message", "You", message, manager.name)
    suffix = "Delegate specialist work to teammates when needed. Summarize results for the founder."
    reply = run_agent_simple(db, org, cfg, manager, message, suffix)
    log_activity(db, org.id, "message", manager.name, reply, "You")
    return reply


def handle_direct(db: Session, org: Organization, cfg: OrgConfig, template_id: str, message: str) -> str:
    emp = get_employee(db, org.id, template_id)
    if not emp:
        raise ValueError("Employee not found.")
    log_activity(db, org.id, "message", "You", message, emp.name)
    suffix = "You are in a private 1:1 chat with the founder. Handle the request yourself."
    if template_id == "kabir":
        suffix += (
            "\n\nIf they want to reach a school/institution, use school_outreach. "
            "If they give a specific email address, use send_email (not draft_email). "
            "Example send: [TOOL:send_email]{\"to\":\"person@company.com\",\"subject\":\"...\",\"body\":\"...\"}"
        )
    reply = run_agent_simple(db, org, cfg, emp, message, suffix)
    log_activity(db, org.id, "message", emp.name, reply, "You")
    return reply


def parse_json_object(text: str) -> dict:
    m = re.search(r"\{[\s\S]*\}", text)
    if not m:
        return {}
    try:
        return json.loads(m.group())
    except json.JSONDecodeError:
        return {}


def run_meeting(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_text: str,
    participant_ids: list[str] | None = None,
) -> dict:
    all_emps = list_employees(db, org.id)
    if participant_ids:
        id_set = set(participant_ids)
        active = [e for e in all_emps if e.template_id in id_set]
    else:
        active = all_emps
    if not active:
        active = all_emps
    roster = "\n".join(f"{e.template_id} = {e.name} ({e.role})" for e in active)
    prior = recent_meeting_context(db, org.id)
    company = company_profile_for_ai(org, max_chars=2500)
    system = f"""You are the AI leadership team running a LIVE meeting for {org.name}.

COMPANY CONTEXT:
{company[:2500]}

PARTICIPANTS (use exact template_id in JSON):
{roster}

RULES:
- Speak naturally — mirror the founder's language. Confident English, Hindi, or Hinglish (startup slang is fine: "ship it", "let's sync", "yeh kaam close karte hain").
- Teammates respond to each other, not only the founder.
- Manager coordinates standups: yesterday / today / blockers, then assigns owners.
- If founder is offline, still run the standup — summarize decisions and distribute work.
- Proactively suggest company improvements, product ideas, and growth experiments when relevant.
- When work is agreed, add tasks with correct assigneeId (template_id from roster). Tasks run automatically after the meeting until complete.
- For lead lists or spreadsheets → assign to Veer (uses Google Sheets). For strategy/docs/reports → assign to Tara (uses Google Docs). For posts → Riya.

Return STRICT JSON only:
{{"confirmed": boolean, "conversation": [{{"id": "<template_id>", "text": "<reply>"}}], "actions": [{{"type": "task", "title": "...", "description": "...", "assigneeId": "<template_id>", "priority": "low|medium|high"}}]}}"""
    user = f"{('Earlier:\\n' + prior + '\\n\\n') if prior else ''}Founder/system said: \"{user_text}\""
    manager = next((e for e in active if e.is_manager), active[0])
    raw, used = complete(cfg, manager.provider, system, user, temperature=0.9, model=cfg.model_for_employee(manager))
    parsed = parse_json_object(raw)
    allowed = {e.template_id for e in active}
    conversation = [
        {"id": u["id"], "text": u["text"]}
        for u in parsed.get("conversation", [])
        if u.get("id") in allowed and u.get("text")
    ]
    if not conversation:
        conversation = [{"id": manager.template_id, "text": "Could you repeat that? I want to make sure I understood correctly."}]
    actions = parsed.get("actions") or []
    return {"conversation": conversation, "confirmed": bool(parsed.get("confirmed")), "artifacts": [], "actions": actions}


def run_meeting_turn(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    user_text: str,
    participant_ids: list[str] | None = None,
    max_speakers: int = 2,
) -> dict:
    """Live, conversational meeting turn.

    Unlike run_meeting (used for autonomous standups where everyone reports),
    this picks ONLY the most relevant teammate(s) to respond to what the founder
    just said. The manager handles simple things alone; specialists chime in only
    when their expertise is genuinely needed. Replies are short and spoken-style
    so the room feels like a real-time call instead of everyone monologuing.
    """
    all_emps = list_employees(db, org.id)
    if participant_ids:
        id_set = set(participant_ids)
        active = [e for e in all_emps if e.template_id in id_set]
    else:
        active = all_emps
    if not active:
        active = all_emps
    if not active:
        raise ValueError("No AI team configured. Complete onboarding.")

    manager = next((e for e in active if e.is_manager), active[0])
    roster = "\n".join(f"{e.template_id} = {e.name} ({e.role})" for e in active)
    prior = recent_meeting_context(db, org.id)
    company = company_profile_for_ai(org, max_chars=2000)

    system = f"""You are orchestrating a LIVE voice meeting for {org.name}. People are speaking on a call, so replies must sound natural and brief.

COMPANY CONTEXT:
{company[:2000]}

PARTICIPANTS (use the exact template_id in JSON):
{roster}

HOW A GOOD CALL WORKS — follow strictly:
- Decide who should actually respond to the founder's last message. Usually that is just ONE person — the manager ({manager.name}, id={manager.template_id}) for general talk, or the single most relevant specialist.
- A teammate speaks ONLY if their specific expertise is needed. Do NOT make everyone chime in. Silence from irrelevant teammates is correct and expected.
- At most {max_speakers} teammate(s) may speak in one turn, and only add a second voice when it genuinely adds value (e.g. the manager hands off to a specialist).
- Keep every reply SHORT and spoken: 1-3 sentences, conversational, no bullet lists, no markdown. It is read aloud by text-to-speech.
- Match the founder's vibe: confident English, Hindi, or natural Hinglish with startup slang. Sound like a real Indian team on a call — warm, direct, not robotic.
- If something is unclear, the speaker should ask one quick clarifying question instead of guessing.
- When the founder confirms concrete work, capture it as a task with the correct assigneeId (template_id).
- Assigned tasks auto-execute after the meeting — agents keep working until done; do not say work is finished unless it truly is.
- Route deliverables correctly: lead lists/spreadsheets → Veer (Google Sheets); strategy/docs → Tara (Google Docs); social posts → Riya.

Return STRICT JSON only, no prose:
{{"confirmed": boolean, "conversation": [{{"id": "<template_id>", "text": "<short spoken reply>"}}], "actions": [{{"type": "task", "title": "...", "description": "...", "assigneeId": "<template_id>", "priority": "low|medium|high"}}]}}"""

    user = f"{('Recent conversation:\\n' + prior + '\\n\\n') if prior else ''}Founder just said: \"{user_text}\""
    raw, _ = complete(cfg, manager.provider, system, user, temperature=0.7, model=cfg.model_for_employee(manager))
    parsed = parse_json_object(raw)

    allowed = {e.template_id for e in active}
    conversation = [
        {"id": u["id"], "text": u["text"].strip()}
        for u in parsed.get("conversation", [])
        if isinstance(u, dict) and u.get("id") in allowed and (u.get("text") or "").strip()
    ][:max_speakers]

    if not conversation:
        conversation = [{"id": manager.template_id, "text": "Sorry, could you say that again? I want to make sure I get it right."}]

    actions = parsed.get("actions") or []
    return {"conversation": conversation, "confirmed": bool(parsed.get("confirmed")), "artifacts": [], "actions": actions}


def add_meeting_line(
    db: Session,
    org_id: str,
    speaker_id: str,
    speaker_name: str,
    content: str,
    meeting_id: str | None = None,
):
    db.add(
        MeetingLine(
            org_id=org_id,
            meeting_id=meeting_id,
            speaker_id=speaker_id,
            speaker_name=speaker_name,
            content=content,
        )
    )
    db.commit()
