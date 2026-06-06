"""Unified activity timeline — meetings, tasks, docs, emails, community."""

from __future__ import annotations

import json
from datetime import datetime

from sqlalchemy.orm import Session

from app.models import ActivityLog, CommunityMessage, Draft, MeetingLine, Notification, Task


def build_timeline(db: Session, org_id: str, *, limit: int = 80) -> list[dict]:
    items: list[dict] = []

    for a in (
        db.query(ActivityLog)
        .filter(ActivityLog.org_id == org_id)
        .order_by(ActivityLog.id.desc())
        .limit(limit)
        .all()
    ):
        href = "/"
        if a.kind in ("meeting",):
            href = "/meeting"
        elif a.kind in ("task", "tool"):
            href = "/tasks"
        elif a.kind in ("community", "message"):
            href = "/community"
        elif a.kind in ("document",):
            href = "/founders"
        items.append({
            "id": f"act-{a.id}",
            "ts": a.created_at.isoformat(),
            "category": a.kind,
            "icon": _icon(a.kind),
            "title": a.actor,
            "body": (a.content or "")[:500],
            "href": href,
            "actor": a.actor,
        })

    for t in (
        db.query(Task)
        .filter(Task.org_id == org_id)
        .order_by(Task.created_at.desc())
        .limit(40)
        .all()
    ):
        items.append({
            "id": f"task-{t.id}",
            "ts": t.created_at.isoformat(),
            "category": "task",
            "icon": "tasks",
            "title": t.title,
            "body": f"{t.status.replace('_', ' ')} · {t.result[:120] if t.result else (t.description or '')[:120]}",
            "href": "/tasks",
            "actor": t.created_by or "System",
            "status": t.status,
        })

    for d in (
        db.query(Draft)
        .filter(Draft.org_id == org_id)
        .order_by(Draft.id.desc())
        .limit(40)
        .all()
    ):
        meta = {}
        try:
            meta = json.loads(d.meta_json or "{}")
        except json.JSONDecodeError:
            pass
        kind_label = d.kind.replace("_", " ")
        items.append({
            "id": f"draft-{d.id}",
            "ts": d.created_at.isoformat(),
            "category": "draft",
            "icon": "drafts",
            "title": d.title,
            "body": f"{kind_label} · {d.author} · {d.status}",
            "href": "/drafts" if d.status != "pending" else "/inbox",
            "actor": d.author,
            "url": meta.get("url"),
        })

    for n in (
        db.query(Notification)
        .filter(Notification.org_id == org_id)
        .order_by(Notification.created_at.desc())
        .limit(30)
        .all()
    ):
        items.append({
            "id": f"notif-{n.id}",
            "ts": n.created_at.isoformat(),
            "category": n.kind,
            "icon": "bell",
            "title": n.title,
            "body": (n.body or "")[:200],
            "href": n.href or "/notifications",
            "actor": "System",
        })

    for m in (
        db.query(CommunityMessage)
        .filter(CommunityMessage.org_id == org_id)
        .order_by(CommunityMessage.created_at.desc())
        .limit(30)
        .all()
    ):
        items.append({
            "id": f"comm-{m.id}",
            "ts": m.created_at.isoformat(),
            "category": "community",
            "icon": "community",
            "title": m.author_name,
            "body": (m.content or "")[:300],
            "href": "/community",
            "actor": m.author_name,
        })

    for line in (
        db.query(MeetingLine)
        .filter(MeetingLine.org_id == org_id)
        .order_by(MeetingLine.id.desc())
        .limit(25)
        .all()
    ):
        items.append({
            "id": f"meet-{line.id}",
            "ts": line.created_at.isoformat(),
            "category": "meeting",
            "icon": "meeting",
            "title": line.speaker_name,
            "body": (line.content or "")[:300],
            "href": "/meeting",
            "actor": line.speaker_name,
        })

    items.sort(key=lambda x: x["ts"], reverse=True)
    return items[:limit]


def _icon(kind: str) -> str:
    return {
        "meeting": "meeting",
        "task": "tasks",
        "tool": "tasks",
        "community": "community",
        "message": "chat",
        "document": "drafts",
        "email": "drafts",
        "webhook": "bell",
        "system": "office",
    }.get(kind, "office")
