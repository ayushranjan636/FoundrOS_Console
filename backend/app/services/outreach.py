"""End-to-end school outreach: lookup contact → compose → send email → track task."""

from __future__ import annotations

import json

from sqlalchemy.orm import Session

from app.models import Draft, Organization, Task
from app.services.email_send import EmailSendError, send_org_email
from app.services.llm import complete
from app.services.org_config import OrgConfig, company_name
from app.services.platform_tokens import connected_mail_provider
from app.services.school_lookup import lookup_school_contact
from app.services.tools import log_activity


def _compose_email(
    org: Organization,
    cfg: OrgConfig,
    *,
    school_name: str,
    product_name: str,
    purpose: str,
    contact_name: str,
    notes: str,
) -> tuple[str, str]:
    cn = company_name(org)
    system = f"""You write concise, professional partnership outreach emails for {cn}.
Product: {product_name}
Tone: warm, respectful, specific — not spammy. 150-220 words. Plain text only, no markdown."""
    user = f"""Write an email to {school_name}.
Purpose: {purpose}
Recipient: {contact_name or 'School leadership team'}
Extra context from founder: {notes or 'None'}

Return STRICT JSON: {{"subject":"...","body":"..."}}"""
    raw, _ = complete(cfg, "openai", system, user, temperature=0.6)
    import re

    m = re.search(r"\{[\s\S]*\}", raw)
    if m:
        try:
            data = json.loads(m.group())
            return data.get("subject", f"Partnership opportunity — {product_name}"), data.get("body", raw)
        except json.JSONDecodeError:
            pass
    return (
        f"Partnership inquiry: {product_name} × {school_name}",
        raw.strip(),
    )


def _update_task(db: Session, task: Task, **fields):
    for k, v in fields.items():
        setattr(task, k, v)
    db.commit()


def run_school_outreach(
    db: Session,
    org: Organization,
    cfg: OrgConfig,
    author: str,
    ai_employee_id: str | None,
    args: dict,
) -> str:
    school_name = str(args.get("school_name", "")).strip()
    if not school_name:
        return "Please specify which school to contact (school_name)."

    from app.services.meetings import resolve_assignee_id

    created_by = str(args.get("created_by") or author).strip()
    emp_id = resolve_assignee_id(db, org.id, ai_employee_id)

    product = str(args.get("product_name") or org.product or org.name or "our product").strip()
    purpose = str(args.get("purpose") or "partnership").strip()
    notes = str(args.get("notes") or "").strip()
    override_email = str(args.get("contact_email") or "").strip().lower()

    mail_provider = connected_mail_provider(db, org.id)
    if not mail_provider:
        return (
            "Connect Gmail or Zoho Mail in Settings → Integrations first — "
            "I need your account to send outreach emails."
        )

    task = Task(
        org_id=org.id,
        title=f"Outreach: {school_name}",
        description=f"Finding contact and sending {purpose} email for {product}…",
        status="in_progress",
        priority="high",
        assignee_type="ai",
        ai_employee_id=emp_id,
        kpi_tag="outreach",
        created_by=created_by,
    )
    db.add(task)
    db.commit()
    db.refresh(task)

    log_activity(
        db,
        org.id,
        "tool",
        author,
        f"Started outreach to {school_name} (task #{task.id}).",
    )

    try:
        contact = lookup_school_contact(school_name, org, cfg)
        email = override_email or (contact.get("email") or "").strip().lower()
        contact_name = contact.get("contact_name") or "Sir/Madam"

        _update_task(
            db,
            task,
            description=(
                f"School: {school_name}\n"
                f"Contact: {contact_name}\n"
                f"Email: {email or 'not found'}\n"
                f"Website: {contact.get('website') or '—'}\n"
                f"Confidence: {contact.get('confidence', 'low')}"
            ),
        )

        if not email:
            candidates = contact.get("candidates") or []
            hint = f" Possible emails found: {', '.join(candidates)}" if candidates else ""
            _update_task(
                db,
                task,
                status="review",
                result=f"Could not verify an official email for {school_name}.{hint} Add contact_email and retry.",
            )
            return (
                f"I created task #{task.id} but couldn't find a verified email for {school_name}. "
                f"Please check Tasks or reply with the contact email so I can send."
            )

        subject, body = _compose_email(
            org,
            cfg,
            school_name=school_name,
            product_name=product,
            purpose=purpose,
            contact_name=contact_name,
            notes=notes,
        )

        send_info = send_org_email(db, org.id, email, subject, body, prefer=mail_provider)

        d = Draft(
            org_id=org.id,
            author=author,
            kind="email",
            title=subject,
            body=body,
            status="approved",
            meta_json=json.dumps(
                {
                    "to": email,
                    "subject": subject,
                    "school": school_name,
                    "sent": True,
                    "provider": send_info.get("provider"),
                    "taskId": task.id,
                }
            ),
        )
        db.add(d)
        db.commit()
        db.refresh(d)

        _update_task(
            db,
            task,
            status="done",
            done_by=author,
            result=(
                f"Email sent to {email} via {send_info.get('provider')} "
                f"(from {send_info.get('from', 'connected account')}). Draft #{d.id} saved."
            ),
        )

        log_activity(
            db,
            org.id,
            "tool",
            author,
            f"Sent outreach email to {school_name} ({email}). Task #{task.id} complete.",
        )

        return (
            f"Done! I found **{email}** for {school_name}, sent a {purpose} email about **{product}** "
            f"from your {send_info.get('provider')} account. Task #{task.id} is marked done — "
            f"track it anytime in Tasks."
        )

    except EmailSendError as exc:
        _update_task(db, task, status="review", result=str(exc))
        return f"Outreach task #{task.id} paused: {exc}"
    except Exception as exc:
        _update_task(db, task, status="review", result=str(exc)[:500])
        return f"Outreach task #{task.id} hit an error: {exc}"
