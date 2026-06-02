"""Extract text and manage company document files."""

from __future__ import annotations

import io
from pathlib import Path

from app.config import settings


TEXT_EXTENSIONS = {".txt", ".md", ".csv", ".json", ".html", ".htm", ".xml", ".log", ".yaml", ".yml"}


def org_upload_dir(org_id: str) -> Path:
    p = Path(settings.uploads_dir) / org_id
    p.mkdir(parents=True, exist_ok=True)
    return p


def extract_text(filename: str, data: bytes) -> str:
    ext = Path(filename).suffix.lower()
    if ext in TEXT_EXTENSIONS:
        for enc in ("utf-8", "latin-1"):
            try:
                return data.decode(enc)
            except UnicodeDecodeError:
                continue
        return data.decode("utf-8", errors="replace")
    if ext == ".pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(data))
            parts = []
            for page in reader.pages[:50]:
                parts.append(page.extract_text() or "")
            return "\n".join(parts).strip()
        except Exception:
            return ""
    return ""


def make_excerpt(text: str, limit: int = 400) -> str:
    t = " ".join(text.split())
    return t[:limit] + ("…" if len(t) > limit else "")
