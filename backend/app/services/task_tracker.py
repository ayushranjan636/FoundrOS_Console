"""Task tracker — only records genuine completed or in-progress work."""

from __future__ import annotations

from sqlalchemy.orm import Session

from app.models import Task, uid
from app.services.meetings import resolve_assignee_id
from app.services.webhooks import dispatch_webhook


def record_task(
    db: Session,
    org_id: str,
    *,
    title: str,
    description: str | None = None,
    result: str | None = None,
    status: str = "done",
    priority: str = "medium",
    kpi_tag: str,
    created_by: str,
    done_by: str | None = None,
    assignee_template_id: str | None = None,
) -> Task:
    emp_id = resolve_assignee_id(db, org_id, assignee_template_id) if assignee_template_id else None
    t = Task(
        id=uid(),
        org_id=org_id,
        title=title[:512],
        description=(description or "")[:2000] or None,
        result=(result or "")[:4000] or None,
        status=status,
        priority=priority,
        assignee_type="ai" if emp_id else "user",
        ai_employee_id=emp_id,
        kpi_tag=kpi_tag,
        created_by=created_by[:128],
        done_by=(done_by or "")[:128] or None,
    )
    db.add(t)
    db.commit()
    db.refresh(t)
    dispatch_webhook(db, org_id, "task", {"id": t.id, "title": t.title, "status": t.status, "kpiTag": kpi_tag})
    return t


def record_email_sent(
    db: Session,
    org_id: str,
    *,
    to: str,
    subject: str,
    from_address: str,
    provider: str,
    created_by: str,
    done_by: str = "Kabir",
) -> Task:
    return record_task(
        db,
        org_id,
        title=f"Email: {subject[:80]}",
        description=f"To: {to}\nFrom: {from_address}\nProvider: {provider}",
        result=f"Sent to {to} from {from_address} via {provider}.",
        status="done",
        priority="medium",
        kpi_tag="email",
        created_by=created_by,
        done_by=done_by,
        assignee_template_id="kabir",
    )


def record_google_sheet(
    db: Session,
    org_id: str,
    *,
    title: str,
    url: str,
    lead_count: int,
    city: str,
    created_by: str,
    done_by: str = "Veer",
    linked_task_id: str | None = None,
) -> Task:
    result = f"{lead_count} leads in {city}. Sheet: {url}"
    if linked_task_id:
        task = db.query(Task).filter(Task.id == linked_task_id, Task.org_id == org_id).first()
        if task:
            task.title = f"Leads: {city} ({lead_count})"[:512]
            task.description = f"Google Sheet: {title}\n{url}"[:2000]
            task.result = result[:4000]
            task.status = "done"
            task.kpi_tag = "google_sheet"
            task.done_by = done_by[:128]
            db.commit()
            dispatch_webhook(db, org_id, "task", {"id": task.id, "title": task.title, "status": "done", "kpiTag": "google_sheet"})
            return task
    return record_task(
        db,
        org_id,
        title=f"Leads: {city} ({lead_count})",
        description=f"Google Sheet: {title}\n{url}",
        result=f"{lead_count} leads in {city}. Sheet: {url}",
        status="done",
        priority="high",
        kpi_tag="google_sheet",
        created_by=created_by,
        done_by=done_by,
        assignee_template_id="veer",
    )


def record_google_doc(
    db: Session,
    org_id: str,
    *,
    title: str,
    url: str,
    created_by: str,
    done_by: str = "Tara",
    linked_task_id: str | None = None,
) -> Task:
    result = f"Strategy doc ready for review: {url}"
    if linked_task_id:
        task = db.query(Task).filter(Task.id == linked_task_id, Task.org_id == org_id).first()
        if task:
            task.title = f"Doc: {title[:70]}"[:512]
            task.description = f"Google Doc: {title}\n{url}"[:2000]
            task.result = result[:4000]
            task.status = "review"
            task.kpi_tag = "google_doc"
            task.done_by = done_by[:128]
            db.commit()
            dispatch_webhook(db, org_id, "task", {"id": task.id, "title": task.title, "status": "review", "kpiTag": "google_doc"})
            return task
    return record_task(
        db,
        org_id,
        title=f"Doc: {title[:70]}",
        description=f"Google Doc: {title}\n{url}",
        result=f"Strategy doc ready for review: {url}",
        status="review",
        priority="medium",
        kpi_tag="google_doc",
        created_by=created_by,
        done_by=done_by,
        assignee_template_id="tara",
    )
