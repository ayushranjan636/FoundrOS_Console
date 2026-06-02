import json

from sqlalchemy.orm import Session

from app.models import ChatMessage


def _parse_attachments(raw: str | None) -> list[dict]:
    if not raw:
        return []
    try:
        data = json.loads(raw)
        return data if isinstance(data, list) else []
    except json.JSONDecodeError:
        return []


def get_chat_history(db: Session, org_id: str, employee_id: str | None = None, limit: int = 60) -> list[dict]:
    q = db.query(ChatMessage).filter(ChatMessage.org_id == org_id)
    if employee_id:
        q = q.filter(ChatMessage.employee_id == employee_id)
    else:
        q = q.filter(ChatMessage.employee_id.is_(None))
    rows = q.order_by(ChatMessage.id.desc()).limit(limit).all()
    rows.reverse()
    out = []
    for r in rows:
        msg = {"role": "user" if r.role == "user" else "bot", "text": r.content, "ts": r.created_at.isoformat()}
        atts = _parse_attachments(r.attachments_json)
        if atts:
            msg["attachments"] = atts
        out.append(msg)
    return out


def save_chat_exchange(
    db: Session,
    org_id: str,
    employee_id: str | None,
    user_text: str,
    assistant_text: str,
    user_attachments: list[dict] | None = None,
):
    att_json = json.dumps(user_attachments) if user_attachments else None
    db.add(
        ChatMessage(
            org_id=org_id,
            employee_id=employee_id,
            role="user",
            content=user_text,
            attachments_json=att_json,
        )
    )
    db.add(ChatMessage(org_id=org_id, employee_id=employee_id, role="assistant", content=assistant_text))
    db.commit()
