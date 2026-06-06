"""Google Workspace API helpers (Sheets, Docs, Drive, Gmail)."""

from __future__ import annotations

import httpx
from sqlalchemy.orm import Session

from app.services.google_oauth import get_google_credentials


class GoogleWorkspaceError(Exception):
    pass


def _headers(access_token: str) -> dict:
    return {"Authorization": f"Bearer {access_token}", "Content-Type": "application/json"}


def google_connected(db: Session, org_id: str) -> bool:
    return get_google_credentials(db, org_id) is not None


def _require_google(db: Session, org_id: str) -> dict:
    creds = get_google_credentials(db, org_id)
    if not creds:
        raise GoogleWorkspaceError(
            "Connect your Google Account in Settings → Integrations (Sheets, Docs, or Gmail)."
        )
    return creds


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


def create_spreadsheet(
    db: Session,
    org_id: str,
    *,
    title: str,
    headers: list[str],
    rows: list[list[str]],
) -> dict:
    creds = _require_google(db, org_id)
    token = creds["access_token"]
    with httpx.Client(timeout=60.0) as client:
        res = client.post(
            "https://sheets.googleapis.com/v4/spreadsheets",
            headers=_headers(token),
            json={"properties": {"title": title[:200]}},
        )
        if res.status_code != 200:
            raise GoogleWorkspaceError(f"Could not create spreadsheet ({res.status_code}): {res.text[:300]}")
        data = res.json()
        sheet_id = data["spreadsheetId"]
        sheet_url = data.get("spreadsheetUrl") or f"https://docs.google.com/spreadsheets/d/{sheet_id}/edit"

        values = [headers] + rows
        res = client.put(
            f"https://sheets.googleapis.com/v4/spreadsheets/{sheet_id}/values/A1",
            params={"valueInputOption": "USER_ENTERED"},
            headers=_headers(token),
            json={"values": values},
        )
        if res.status_code != 200:
            raise GoogleWorkspaceError(f"Could not fill spreadsheet ({res.status_code}): {res.text[:300]}")

    return {"id": sheet_id, "url": sheet_url, "title": title, "rowCount": len(rows)}


def create_document(db: Session, org_id: str, *, title: str, body: str) -> dict:
    creds = _require_google(db, org_id)
    token = creds["access_token"]
    with httpx.Client(timeout=60.0) as client:
        res = client.post(
            "https://docs.googleapis.com/v1/documents",
            headers=_headers(token),
            json={"title": title[:200]},
        )
        if res.status_code != 200:
            raise GoogleWorkspaceError(f"Could not create document ({res.status_code}): {res.text[:300]}")
        doc_id = res.json()["documentId"]

        if body.strip():
            res = client.post(
                f"https://docs.googleapis.com/v1/documents/{doc_id}:batchUpdate",
                headers=_headers(token),
                json={
                    "requests": [
                        {
                            "insertText": {
                                "location": {"index": 1},
                                "text": body[:50000],
                            }
                        }
                    ]
                },
            )
            if res.status_code != 200:
                raise GoogleWorkspaceError(f"Could not write document ({res.status_code}): {res.text[:300]}")

    url = f"https://docs.google.com/document/d/{doc_id}/edit"
    return {"id": doc_id, "url": url, "title": title}
