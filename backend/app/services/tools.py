import json
import re

from sqlalchemy.orm import Session

from app.models import ActivityLog, Draft, Organization, Task
from app.services.llm import complete
from app.services.org_config import OrgConfig, company_name, employee_tools, resolve_prompt
from app.services.usage import estimate_llm_cost, log_usage


def log_activity(db: Session, org_id: str, kind: str, actor: str, content: str, target: str | None = None):
    db.add(ActivityLog(org_id=org_id, kind=kind, actor=actor, target=target, content=content))
    db.commit()


def create_draft(db: Session, org_id: str, author: str, kind: str, title: str, body: str, meta: dict | None = None) -> Draft:
    d = Draft(
        org_id=org_id,
        author=author,
        kind=kind,
        title=title,
        body=body,
        meta_json=json.dumps(meta or {}),
    )
    db.add(d)
    db.commit()
    db.refresh(d)
    return d


TOOL_SCHEMAS = {
    "draft_social_post": {
        "name": "draft_social_post",
        "description": "Save a social media post draft for review.",
        "parameters": {
            "type": "object",
            "properties": {
                "platform": {"type": "string"},
                "content": {"type": "string"},
                "hashtags": {"type": "string"},
            },
            "required": ["platform", "content"],
        },
    },
    "draft_email": {
        "name": "draft_email",
        "description": "Save an email draft for review.",
        "parameters": {
            "type": "object",
            "properties": {
                "to": {"type": "string"},
                "subject": {"type": "string"},
                "body": {"type": "string"},
            },
            "required": ["subject", "body"],
        },
    },
    "create_task": {
        "name": "create_task",
        "description": "Create a task for the team.",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "description": {"type": "string"},
                "priority": {"type": "string"},
            },
            "required": ["title"],
        },
    },
}


def run_tool(db: Session, org: Organization, author: str, name: str, args: dict) -> str:
    if name == "draft_social_post":
        platform = args.get("platform", "Social")
        body = str(args.get("content", "")).strip()
        if args.get("hashtags"):
            body += f"\n\n{args['hashtags']}"
        d = create_draft(db, org.id, author, "social_post", f"{platform} post", body, {"platform": platform})
        log_activity(db, org.id, "tool", author, f"Drafted a {platform} post (draft #{d.id}).")
        return f"Saved {platform} post as draft #{d.id}."
    if name == "draft_email":
        to = args.get("to", "")
        subject = args.get("subject", "(no subject)")
        d = create_draft(db, org.id, author, "email", subject, str(args.get("body", "")), {"to": to, "subject": subject})
        log_activity(db, org.id, "tool", author, f"Drafted email to {to or 'TBD'} (draft #{d.id}).")
        return f"Saved email as draft #{d.id}."
    if name == "create_task":
        t = Task(
            org_id=org.id,
            title=str(args.get("title", "Task"))[:512],
            description=args.get("description"),
            priority=args.get("priority", "medium"),
            assignee_type="ai",
        )
        db.add(t)
        db.commit()
        log_activity(db, org.id, "tool", author, f"Created task: {t.title}")
        return f"Created task #{t.id}: {t.title}"
    return f"Unknown tool {name}"


def _try_tool_call(text: str) -> tuple[str, dict] | None:
    m = re.search(r"\[TOOL:(\w+)\](\{[\s\S]*?\})", text)
    if m:
        try:
            return m.group(1), json.loads(m.group(2))
        except json.JSONDecodeError:
            pass
    return None


def run_agent_simple(db: Session, org: Organization, cfg: OrgConfig, emp, task: str, suffix: str = "") -> str:
    tools = employee_tools(emp)
    tool_hint = ""
    if tools:
        tool_hint = (
            "\n\nIf you need to save a deliverable, append ONE line at the end:\n"
            "[TOOL:tool_name]{\"key\":\"value\"}\n"
            f"Available tools: {', '.join(tools)}"
        )
    system = resolve_prompt(emp.system_prompt, org) + (f"\n\n{suffix}" if suffix else "") + tool_hint
    model = cfg.model_for_employee(emp)
    text, used = complete(cfg, emp.provider, system, task, model=model)
    log_usage(
        db,
        org.id,
        "llm",
        used,
        units=len(system) + len(task) + len(text),
        unit_type="chars",
        model=model,
        cost_inr=estimate_llm_cost(used, len(system) + len(task), len(text)),
    )
    parsed = _try_tool_call(text)
    if parsed:
        name, args = parsed
        if name in tools or name in TOOL_SCHEMAS:
            tool_result = run_tool(db, org, emp.name, name, args)
            clean = text.split("[TOOL:")[0].strip()
            return f"{clean}\n\n{tool_result}".strip()
    return text
