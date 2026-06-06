"""Company memory — index deliverables so agents stay consistent."""

from __future__ import annotations

import json
import re

from sqlalchemy.orm import Session

from app.models import KnowledgeEntry, uid


def index_deliverable(
    db: Session,
    org_id: str,
    *,
    source_type: str,
    source_id: str,
    title: str,
    excerpt: str,
    url: str | None = None,
) -> KnowledgeEntry:
    row = (
        db.query(KnowledgeEntry)
        .filter(
            KnowledgeEntry.org_id == org_id,
            KnowledgeEntry.source_type == source_type,
            KnowledgeEntry.source_id == str(source_id),
        )
        .first()
    )
    if row:
        row.title = title[:512]
        row.excerpt = excerpt[:4000]
        row.url = url
        db.commit()
        db.refresh(row)
        return row
    row = KnowledgeEntry(
        id=uid(),
        org_id=org_id,
        source_type=source_type,
        source_id=str(source_id),
        title=title[:512],
        excerpt=excerpt[:4000],
        url=url,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def memory_context(db: Session, org_id: str, query: str = "", limit: int = 8) -> str:
    rows = (
        db.query(KnowledgeEntry)
        .filter(KnowledgeEntry.org_id == org_id)
        .order_by(KnowledgeEntry.created_at.desc())
        .limit(40)
        .all()
    )
    if not rows:
        return ""
    q = query.lower()
    scored: list[tuple[int, KnowledgeEntry]] = []
    for r in rows:
        score = 0
        blob = f"{r.title} {r.excerpt}".lower()
        for word in re.findall(r"[a-z0-9]{4,}", q):
            if word in blob:
                score += 2
        scored.append((score, r))
    scored.sort(key=lambda x: x[0], reverse=True)
    picked = [r for s, r in scored if s > 0][:limit] if q.strip() else rows[:limit]
    if not picked:
        picked = rows[:limit]
    lines = []
    for r in picked:
        line = f"- [{r.source_type}] {r.title}"
        if r.url:
            line += f" ({r.url})"
        if r.excerpt:
            line += f": {r.excerpt[:180]}"
        lines.append(line)
    return "COMPANY MEMORY (past deliverables — stay consistent, do not contradict):\n" + "\n".join(lines)
