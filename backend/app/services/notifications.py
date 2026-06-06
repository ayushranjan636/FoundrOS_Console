"""Persistent notifications."""

import json

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.models import Notification, uid


def push_notification(
    db: Session,
    org_id: str,
    kind: str,
    title: str,
    body: str = "",
    href: str = "/",
    requires_action: bool = False,
    action_type: str | None = None,
    action_payload: dict | None = None,
    user_id: str | None = None,
) -> Notification:
    n = Notification(
        id=uid(),
        org_id=org_id,
        user_id=user_id,
        kind=kind,
        title=title,
        body=body,
        href=href,
        requires_action=requires_action,
        action_type=action_type,
        action_payload_json=json.dumps(action_payload or {}),
    )
    db.add(n)
    db.commit()
    db.refresh(n)
    try:
        from app.services.external_notify import ping_founders

        ping_founders(db, org_id, title, body, href)
    except Exception:
        pass
    return n


def list_notifications(
    db: Session,
    org_id: str,
    user_id: str | None = None,
    limit: int = 30,
    unread_only: bool = False,
) -> list[Notification]:
    q = db.query(Notification).filter(Notification.org_id == org_id)
    if user_id:
        q = q.filter(or_(Notification.user_id.is_(None), Notification.user_id == user_id))
    if unread_only:
        q = q.filter(Notification.read == False)  # noqa: E712
    return q.order_by(Notification.created_at.desc()).limit(limit).all()


def mark_read(db: Session, org_id: str, notification_id: str, user_id: str | None = None):
    q = db.query(Notification).filter(Notification.id == notification_id, Notification.org_id == org_id)
    if user_id:
        q = q.filter(or_(Notification.user_id.is_(None), Notification.user_id == user_id))
    n = q.first()
    if n:
        n.read = True
        db.commit()


def mark_all_read(db: Session, org_id: str, user_id: str | None = None) -> int:
    q = db.query(Notification).filter(Notification.org_id == org_id, Notification.read == False)  # noqa: E712
    if user_id:
        q = q.filter(or_(Notification.user_id.is_(None), Notification.user_id == user_id))
    rows = q.all()
    for n in rows:
        n.read = True
        if n.requires_action and n.action_type != "standup_start":
            n.requires_action = False
    db.commit()
    return len(rows)


def unread_count(db: Session, org_id: str, user_id: str | None = None) -> int:
    q = db.query(Notification).filter(Notification.org_id == org_id, Notification.read == False)  # noqa: E712
    if user_id:
        q = q.filter(or_(Notification.user_id.is_(None), Notification.user_id == user_id))
    return q.count()
