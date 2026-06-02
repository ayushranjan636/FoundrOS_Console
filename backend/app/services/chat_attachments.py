"""Chat file attachments — photos, PDFs, documents."""

from __future__ import annotations

import mimetypes
from pathlib import Path

from sqlalchemy.orm import Session

from app.models import ChatAttachment, uid
from app.services.documents import extract_text, make_excerpt, org_upload_dir

MAX_BYTES = 10 * 1024 * 1024
ALLOWED_PREFIXES = ("image/", "text/", "application/pdf", "application/json")
ALLOWED_EXACT = {
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-excel",
}


def chat_upload_dir(org_id: str) -> Path:
    p = org_upload_dir(org_id) / "chat"
    p.mkdir(parents=True, exist_ok=True)
    return p


def _allowed(mime: str) -> bool:
    if mime in ALLOWED_EXACT:
        return True
    return any(mime.startswith(p) for p in ALLOWED_PREFIXES)


def save_attachment(db: Session, org_id: str, filename: str, data: bytes, mime_type: str | None = None) -> ChatAttachment:
    if len(data) > MAX_BYTES:
        raise ValueError("File too large (max 10 MB)")
    mime = mime_type or mimetypes.guess_type(filename)[0] or "application/octet-stream"
    if not _allowed(mime):
        raise ValueError("File type not allowed. Use images, PDF, or documents.")
    text = extract_text(filename, data)
    excerpt = make_excerpt(text, 600) if text else ""
    att_id = uid()
    safe_name = Path(filename).name.replace("..", "").replace("/", "")[:200] or "file"
    dest = chat_upload_dir(org_id) / f"{att_id}_{safe_name}"
    dest.write_bytes(data)
    row = ChatAttachment(
        id=att_id,
        org_id=org_id,
        filename=safe_name,
        mime_type=mime,
        size=len(data),
        storage_path=str(dest),
        excerpt=excerpt,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return row


def get_attachment(db: Session, org_id: str, attachment_id: str) -> ChatAttachment | None:
    return (
        db.query(ChatAttachment)
        .filter(ChatAttachment.id == attachment_id, ChatAttachment.org_id == org_id)
        .first()
    )


def attachment_meta(att: ChatAttachment) -> dict:
    is_image = att.mime_type.startswith("image/")
    return {
        "id": att.id,
        "filename": att.filename,
        "mimeType": att.mime_type,
        "size": att.size,
        "isImage": is_image,
        "url": f"/api/v1/workspace/chat/attachments/{att.id}",
    }


def attachments_context(db: Session, org_id: str, attachment_ids: list[str]) -> str:
    if not attachment_ids:
        return ""
    lines = []
    for aid in attachment_ids:
        att = get_attachment(db, org_id, aid)
        if not att:
            continue
        if att.excerpt:
            lines.append(f"- {att.filename} ({att.mime_type}): {att.excerpt}")
        else:
            lines.append(f"- {att.filename} ({att.mime_type}, {att.size} bytes)")
    if not lines:
        return ""
    return "Attachments shared by founder:\n" + "\n".join(lines)
