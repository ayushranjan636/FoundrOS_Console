"""Meeting → task clarity recap."""

from __future__ import annotations


def build_meeting_recap(created: list[dict]) -> dict:
    if not created:
        return {"summary": "No new tasks this turn.", "lines": [], "count": 0}

    google_n = 0
    post_n = 0
    doc_n = 0
    other_n = 0
    lines: list[str] = []

    for t in created:
        title = str(t.get("title") or "")
        lower = title.lower()
        aid = str(t.get("assigneeId") or "").lower()
        if aid == "veer" or any(w in lower for w in ("lead", "sheet", "spreadsheet", "prospect", "crm")):
            google_n += 1
            lines.append(f"📊 {title} → Veer (Google Sheet)")
        elif aid == "tara" or any(w in lower for w in ("doc", "strategy", "plan", "brief", "report")):
            doc_n += 1
            lines.append(f"📄 {title} → Tara (Google Doc)")
        elif aid == "riya" or any(w in lower for w in ("post", "linkedin", "instagram", "social", "caption")):
            post_n += 1
            lines.append(f"📣 {title} → Riya (social post)")
        else:
            other_n += 1
            who = aid.capitalize() if aid else "Team"
            lines.append(f"✓ {title} → {who}")

    n = len(created)
    parts = [f"{n} task{'s' if n != 1 else ''} queued"]
    if google_n:
        parts.append(f"{google_n} Google Sheet{'s' if google_n != 1 else ''}")
    if doc_n:
        parts.append(f"{doc_n} Google Doc{'s' if doc_n != 1 else ''}")
    if post_n:
        parts.append(f"{post_n} for Riya")
    if other_n:
        parts.append(f"{other_n} other")

    return {
        "summary": " · ".join(parts[:3]),
        "lines": lines[:5],
        "count": n,
        "google": google_n,
        "docs": doc_n,
        "posts": post_n,
    }
