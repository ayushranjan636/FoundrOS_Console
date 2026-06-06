"""Inline deliverable previews for task cards."""

from __future__ import annotations

import json
import re

from sqlalchemy.orm import Session

from app.models import Draft, Task


def preview_for_task(db: Session, org_id: str, task: Task) -> dict | None:
    if not task.result and not task.description:
        return None

    text = task.result or task.description or ""
    url_m = re.search(r"https?://[^\s)]+", text)
    url = url_m.group(0) if url_m else None

    if url:
        for d in (
            db.query(Draft)
            .filter(Draft.org_id == org_id)
            .order_by(Draft.id.desc())
            .limit(80)
            .all()
        ):
            meta = {}
            try:
                meta = json.loads(d.meta_json or "{}")
            except json.JSONDecodeError:
                pass
            if meta.get("url") == url or url in (d.body or ""):
                if d.kind == "google_sheet":
                    rows = [ln.strip() for ln in (d.body or "").split("\n") if ln.strip()][:8]
                    return {"type": "sheet", "url": url, "title": d.title, "rows": rows}
                if d.kind in ("google_doc", "marketing_doc"):
                    return {
                        "type": "doc",
                        "url": url,
                        "title": d.title,
                        "summary": (d.body or "")[:450],
                    }
                if d.kind == "social_post":
                    return {"type": "post", "url": url, "title": d.title, "summary": (d.body or "")[:300]}

    lines = [ln.strip() for ln in text.split("\n") if ln.strip()][:6]
    if lines:
        return {"type": "text", "lines": lines, "url": url}
    return {"type": "link", "url": url} if url else None
