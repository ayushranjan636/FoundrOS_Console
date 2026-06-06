import json
import re

from sqlalchemy.orm import Session

from app.models import ActivityLog, Draft, Organization, Task
from app.services.email_send import EmailSendError, send_org_email
from app.services.llm import complete
from app.services.org_config import OrgConfig, company_name, employee_tools, resolve_prompt
from app.services.platform_tokens import prefer_office_mail_provider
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
        "description": "Save an email draft for review (does NOT send).",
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
    "send_email": {
        "name": "send_email",
        "description": "Send an email immediately from the founder's connected Zoho/Gmail/Outlook account.",
        "parameters": {
            "type": "object",
            "properties": {
                "to": {"type": "string"},
                "subject": {"type": "string"},
                "body": {"type": "string"},
            },
            "required": ["to", "subject", "body"],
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
    "school_outreach": {
        "name": "school_outreach",
        "description": "Find a school's contact, send a partnership/outreach email from the founder's connected Gmail/Zoho, and track progress in Tasks.",
        "parameters": {
            "type": "object",
            "properties": {
                "school_name": {"type": "string"},
                "product_name": {"type": "string"},
                "purpose": {"type": "string"},
                "contact_email": {"type": "string"},
                "notes": {"type": "string"},
            },
            "required": ["school_name"],
        },
    },
    "create_leads_sheet": {
        "name": "create_leads_sheet",
        "description": "Research leads and create a Google Sheet with name, email, contact, and notes.",
        "parameters": {
            "type": "object",
            "properties": {
                "city": {"type": "string"},
                "count": {"type": "integer"},
                "segment": {"type": "string"},
                "brief": {"type": "string"},
            },
            "required": ["city"],
        },
    },
    "create_marketing_doc": {
        "name": "create_marketing_doc",
        "description": "Create a Google Doc with a marketing strategy and save a draft for review.",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "body": {"type": "string"},
                "brief": {"type": "string"},
            },
            "required": ["title", "body"],
        },
    },
    "draft_marketing_plan": {
        "name": "draft_marketing_plan",
        "description": "Alias for create_marketing_doc — saves marketing plan to Google Docs.",
        "parameters": {
            "type": "object",
            "properties": {
                "title": {"type": "string"},
                "body": {"type": "string"},
            },
            "required": ["title", "body"],
        },
    },
    "request_brand_assets": {
        "name": "request_brand_assets",
        "description": "Ask the founder for brand logo, colors, fonts, and guidelines before creating social content.",
        "parameters": {
            "type": "object",
            "properties": {
                "needed": {"type": "array", "items": {"type": "string"}},
                "notes": {"type": "string"},
            },
        },
    },
}


def run_tool(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    author: str,
    name: str,
    args: dict,
    *,
    ai_employee_id: str | None = None,
    linked_task_id: str | None = None,
) -> str:
    if name == "draft_social_post":
        platform = args.get("platform", "Social")
        body = str(args.get("content", "")).strip()
        if args.get("hashtags"):
            body += f"\n\n{args['hashtags']}"
        d = create_draft(db, org.id, author, "social_post", f"{platform} post", body, {"platform": platform})
        log_activity(db, org.id, "tool", author, f"Drafted a {platform} post (draft #{d.id}).")
        return f"Saved {platform} post as draft #{d.id} — review in Drafts."
    if name == "request_brand_assets":
        from app.services.notifications import push_notification

        needed = args.get("needed") or ["logo", "brand colors (hex)", "fonts", "tone of voice"]
        if isinstance(needed, str):
            needed = [needed]
        notes = str(args.get("notes") or "").strip()
        checklist = "\n".join(f"• {item}" for item in needed)
        body = f"Please share the following brand assets:\n\n{checklist}"
        if notes:
            body += f"\n\nNotes: {notes}"
        d = create_draft(db, org.id, author, "brand_assets", "Brand assets needed", body, {"needed": needed})
        push_notification(
            db,
            org.id,
            "brand_assets",
            f"{author} needs brand assets",
            f"Upload logo & share colors before social posts. Draft #{d.id}",
            href="/drafts",
        )
        log_activity(db, org.id, "tool", author, f"Requested brand assets (draft #{d.id}).")
        return (
            f"I need your brand assets before I can create on-brand posts:\n{checklist}\n\n"
            f"Reply here with files/colors or check Drafts #{d.id}."
        )
    if name == "draft_email":
        to = args.get("to", "")
        subject = args.get("subject", "(no subject)")
        d = create_draft(db, org.id, author, "email", subject, str(args.get("body", "")), {"to": to, "subject": subject})
        log_activity(db, org.id, "tool", author, f"Drafted email to {to or 'TBD'} (draft #{d.id}).")
        return f"Saved email as draft #{d.id} (not sent — use send_email to deliver)."
    if name == "send_email":
        to = str(args.get("to", "")).strip()
        subject = str(args.get("subject", "")).strip()
        body = str(args.get("body", "")).strip()
        created_by = str(args.get("created_by") or author or "Founder").strip()
        if not to or not subject or not body:
            return "send_email requires to, subject, and body."
        mail_provider = prefer_office_mail_provider(db, org.id)
        if not mail_provider:
            return "Connect Zoho Mail or Gmail in Settings → Integrations first — I cannot send without your mail account."
        try:
            info = send_org_email(db, org.id, to, subject, body, prefer=mail_provider)
            d = create_draft(
                db,
                org.id,
                author,
                "email",
                subject,
                body,
                {
                    "to": to,
                    "subject": subject,
                    "sent": True,
                    "provider": info.get("provider"),
                    "from": info.get("from"),
                },
            )
            d.status = "approved"
            db.commit()
            from app.services.task_tracker import record_email_sent

            record_email_sent(
                db,
                org.id,
                to=to,
                subject=subject,
                from_address=str(info.get("from") or ""),
                provider=str(info.get("provider") or mail_provider),
                created_by=created_by,
                done_by=author,
            )
            log_activity(
                db,
                org.id,
                "tool",
                author,
                f"Sent email to {to} from {info.get('from')} via {info.get('provider')} (draft #{d.id}).",
            )
            return (
                f"Email sent to {to} from {info.get('from')} via {info.get('provider')}. "
                f"Check your Sent folder. Task tracker updated."
            )
        except EmailSendError as exc:
            return f"Could not send email: {exc}"
    if name == "create_task":
        from app.services.meetings import resolve_assignee_id

        emp_id = resolve_assignee_id(db, org.id, ai_employee_id)
        t = Task(
            org_id=org.id,
            title=str(args.get("title", "Task"))[:512],
            description=args.get("description"),
            priority=args.get("priority", "medium"),
            assignee_type="ai",
            ai_employee_id=emp_id,
            kpi_tag="manual",
            created_by=author,
        )
        db.add(t)
        db.commit()
        log_activity(db, org.id, "tool", author, f"Created task: {t.title}")
        return f"Created task #{t.id}: {t.title}"
    if name == "school_outreach":
        from app.services.outreach import run_school_outreach

        return run_school_outreach(db, org, cfg, author, ai_employee_id, args)
    if name in ("create_marketing_doc", "draft_marketing_plan"):
        from app.services.google_workspace import GoogleWorkspaceError, create_document
        from app.services.task_tracker import record_google_doc

        title = str(args.get("title") or "Marketing Strategy").strip()
        body = str(args.get("body") or "").strip()
        created_by = str(args.get("created_by") or author or "Founder").strip()
        if not body:
            return "create_marketing_doc requires title and body."
        try:
            info = create_document(db, org.id, title=title, body=body)
            d = create_draft(
                db,
                org.id,
                author,
                "google_doc",
                title,
                body,
                {
                    "url": info["url"],
                    "docId": info["id"],
                    "googleDoc": True,
                    "brief": args.get("brief"),
                },
            )
            record_google_doc(
                db,
                org.id,
                title=title,
                url=info["url"],
                created_by=created_by,
                done_by=author,
                linked_task_id=linked_task_id,
            )
            from app.services.company_memory import index_deliverable

            index_deliverable(
                db, org.id, source_type="google_doc", source_id=str(d.id),
                title=title, excerpt=body[:2000], url=info["url"],
            )
            log_activity(db, org.id, "tool", author, f"Created Google Doc: {title} (draft #{d.id}).")
            return (
                f'Created Google Doc "{title}" with your marketing strategy.\n\n'
                f"{info['url']}\n\n"
                f"Also saved as draft #{d.id} for review in Drafts."
            )
        except GoogleWorkspaceError as exc:
            return str(exc)
    if name == "create_leads_sheet":
        from app.services.google_workspace import GoogleWorkspaceError, create_spreadsheet
        from app.services.leads_research import LEAD_HEADERS, research_leads
        from app.services.task_tracker import record_google_sheet

        city = str(args.get("city") or "India").strip()
        count = int(args.get("count") or 10)
        count = min(max(count, 1), 50)
        segment = str(args.get("segment") or "B2B sales prospects").strip()
        created_by = str(args.get("created_by") or author or "Founder").strip()
        brief = str(args.get("brief") or "").strip()
        rows = research_leads(
            cfg,
            org,
            city=city,
            count=count,
            segment=segment,
            extra_context=brief,
        )
        if not rows:
            return f"I couldn't find leads for {city}. Try a different city or segment."
        sheet_title = f"Leads — {city} ({len(rows)})"
        try:
            info = create_spreadsheet(db, org.id, title=sheet_title, headers=LEAD_HEADERS, rows=rows)
            summary = "\n".join(
                f"{i + 1}. {r[0] or '—'} @ {r[1] or '—'} — {r[2] or 'email TBD'}" for i, r in enumerate(rows[:5])
            )
            d = create_draft(
                db,
                org.id,
                author,
                "google_sheet",
                sheet_title,
                summary + (f"\n\n… and {len(rows) - 5} more rows in the sheet." if len(rows) > 5 else ""),
                {
                    "url": info["url"],
                    "sheetId": info["id"],
                    "googleSheet": True,
                    "city": city,
                    "leadCount": len(rows),
                },
            )
            record_google_sheet(
                db,
                org.id,
                title=sheet_title,
                url=info["url"],
                lead_count=len(rows),
                city=city,
                created_by=created_by,
                done_by=author,
                linked_task_id=linked_task_id,
            )
            from app.services.company_memory import index_deliverable

            index_deliverable(
                db, org.id, source_type="google_sheet", source_id=str(d.id),
                title=sheet_title, excerpt=summary[:2000], url=info["url"],
            )
            log_activity(db, org.id, "tool", author, f"Created leads sheet: {sheet_title} (draft #{d.id}).")
            return (
                f'Created Google Sheet "{sheet_title}" with {len(rows)} leads.\n\n'
                f"{info['url']}\n\n"
                f"Preview saved as draft #{d.id}. Top leads:\n{summary}"
            )
        except GoogleWorkspaceError as exc:
            return str(exc)
    return f"Unknown tool {name}"


def _try_tool_call(text: str) -> tuple[str, dict] | None:
    m = re.search(r"\[TOOL:(\w+)\](\{[\s\S]*?\})", text)
    if m:
        try:
            return m.group(1), json.loads(m.group(2))
        except json.JSONDecodeError:
            pass
    return None


def run_agent_simple(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    emp,
    task: str,
    suffix: str = "",
    *,
    linked_task_id: str | None = None,
) -> str:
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
            tool_result = run_tool(
                db, org, cfg, emp.name, name, args,
                ai_employee_id=emp.template_id,
                linked_task_id=linked_task_id,
            )
            clean = text.split("[TOOL:")[0].strip()
            return f"{clean}\n\n{tool_result}".strip()
    return text
