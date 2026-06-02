"""Google Workspace API helpers (Sheets, Docs, Drive, Gmail)."""

from __future__ import annotations

import httpx
from sqlalchemy.orm import Session

from app.services.google_oauth import get_google_credentials


def _headers(access_token: str) -> dict:
    return {"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"}


def test_connection(db: Session, org_id: str) -> dict:
    creds = get_google_credentials(db, org_id)
    if not creds:
        return {"ok": False, "error": "Not connected"}
    with httpx.Client(timeout=15.0) as client:
        res = client.get(
            "https://www.googleapis.com/drive/v3/about",
            params={"fields": "user(displayName,emailAddress)"},
            headers=_headers(creds["access_token"]),
        )
        if res.status_code != 200:
            return {"ok": False, "error": f"Drive API error {res.status_code}"}
        user = res.json().get("user", {})
        return {"ok": True, "email": user.get("emailAddress") or creds.get("email"), "name": user.get("displayName")}


def list_recent_drive_files(db: Session, org_id: str, limit: int = 5) -> list[dict]:
    creds = get_google_credentials(db, org_id)
    if not creds:
        return []
    with httpx.Client(timeout=15.0) as client:
        res = client.get(
            "https://www.googleapis.com/drive/v3/files",
            params={"pageSize": limit, "fields": "files(id,name,mimeType,webViewLink)", "orderBy": "modifiedTime desc"},
            headers=_headers(creds["access_token"]),
        )
        if res.status_code != 200:
            return []
        return res.json().get("files", [])
