"""Fetch selectable resources after OAuth connect (pages, channels, mailboxes, etc.)."""

from __future__ import annotations

import json

import httpx
from sqlalchemy.orm import Session

from app.models import OrgIntegration
from app.services.google_oauth import get_google_credentials, is_google_provider
from app.services.google_workspace import list_recent_drive_files, test_connection
from app.services.platform_oauth import PLATFORMS, platform_for_provider


def _cfg(db: Session, org_id: str, provider: str) -> dict | None:
    row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).first()
    if not row or not row.config_json:
        return None
    try:
        return json.loads(row.config_json)
    except json.JSONDecodeError:
        return None


def _access(cfg: dict) -> str | None:
    return cfg.get("access_token")


def list_resources(db: Session, org_id: str, provider: str) -> dict:
    """Return account summary + pickable items for the integration picker UI."""
    if is_google_provider(provider):
        return _google_resources(db, org_id, provider)
    cfg = _cfg(db, org_id, provider)
    if not cfg:
        return {"connected": False, "account": None, "items": []}

    platform = platform_for_provider(provider)
    access = _access(cfg)
    profile = cfg.get("profile") or {}
    account = profile.get("email") or profile.get("name") or profile.get("username") or profile.get("team")

    if platform == "slack" and access:
        return _slack_resources(access, account, cfg)
    if platform == "microsoft" and access:
        return _microsoft_resources(access, account)
    if platform == "meta" and access:
        return _meta_resources(access, account)
    if platform == "notion" and access:
        return _notion_resources(access, account)
    if platform == "hubspot" and access:
        return _hubspot_resources(access, account, profile)
    if platform == "stripe":
        return {
            "connected": True,
            "account": profile.get("account_id") or account,
            "items": [{"id": "default", "label": "Stripe Connect account", "type": "account", "selected": True}],
        }
    if platform == "zoho":
        return {
            "connected": True,
            "account": account or profile.get("api_domain"),
            "items": [{"id": "default", "label": "Zoho account", "type": "account", "selected": True}],
        }
    if platform == "linkedin":
        return {
            "connected": True,
            "account": account,
            "items": [{"id": profile.get("id") or "profile", "label": profile.get("name") or "LinkedIn profile", "type": "profile", "selected": True}],
        }
    if platform == "twitter":
        return {
            "connected": True,
            "account": profile.get("username") or account,
            "items": [{"id": profile.get("id") or "profile", "label": f"@{profile.get('username', 'account')}", "type": "profile", "selected": True}],
        }
    if cfg.get("type") == "api_key":
        return {
            "connected": True,
            "account": "API key connected",
            "items": [{"id": "default", "label": provider, "type": "api_key", "selected": True}],
        }
    return {"connected": True, "account": account, "items": []}


def _google_resources(db: Session, org_id: str, provider: str) -> dict:
    test = test_connection(db, org_id)
    if not test.get("ok"):
        return {"connected": False, "account": None, "items": []}
    email = test.get("email")
    items: list[dict] = []
    if provider == "gmail":
        items.append({"id": "inbox", "label": f"Inbox — {email}", "type": "mailbox", "selected": True})
        items.append({"id": "sent", "label": "Sent mail", "type": "mailbox", "selected": True})
    elif provider == "google_drive":
        for f in list_recent_drive_files(db, org_id, limit=8):
            items.append({"id": f["id"], "label": f["name"], "type": "file", "meta": f.get("mimeType")})
    elif provider == "google_sheets":
        creds = get_google_credentials(db, org_id)
        if creds:
            with httpx.Client(timeout=15.0) as client:
                res = client.get(
                    "https://www.googleapis.com/drive/v3/files",
                    params={
                        "pageSize": 8,
                        "q": "mimeType='application/vnd.google-apps.spreadsheet'",
                        "fields": "files(id,name,webViewLink)",
                    },
                    headers={"Authorization": f"Bearer {creds['access_token']}"},
                )
                if res.status_code == 200:
                    for f in res.json().get("files", []):
                        items.append({"id": f["id"], "label": f["name"], "type": "spreadsheet"})
    elif provider == "google_docs":
        creds = get_google_credentials(db, org_id)
        if creds:
            with httpx.Client(timeout=15.0) as client:
                res = client.get(
                    "https://www.googleapis.com/drive/v3/files",
                    params={
                        "pageSize": 8,
                        "q": "mimeType='application/vnd.google-apps.document'",
                        "fields": "files(id,name,webViewLink)",
                    },
                    headers={"Authorization": f"Bearer {creds['access_token']}"},
                )
                if res.status_code == 200:
                    for f in res.json().get("files", []):
                        items.append({"id": f["id"], "label": f["name"], "type": "document"})
    if not items:
        items.append({"id": "default", "label": f"Google account — {email}", "type": "account", "selected": True})
    selected = _selected_ids(db, org_id, provider)
    for it in items:
        it["selected"] = it["id"] in selected if selected else it.get("selected", False)
    return {"connected": True, "account": email, "items": items}


def _slack_resources(access: str, account: str | None, cfg: dict) -> dict:
    items: list[dict] = []
    with httpx.Client(timeout=15.0) as client:
        res = client.get(
            "https://slack.com/api/conversations.list",
            params={"types": "public_channel,private_channel", "limit": 50},
            headers={"Authorization": f"Bearer {access}"},
        )
        if res.status_code == 200:
            for ch in res.json().get("channels", []):
                items.append({"id": ch["id"], "label": f"#{ch['name']}", "type": "channel"})
    return {"connected": True, "account": account or cfg.get("raw", {}).get("team", {}).get("name"), "items": items}


def _microsoft_resources(access: str, account: str | None) -> dict:
    items: list[dict] = []
    with httpx.Client(timeout=15.0) as client:
        res = client.get(
            "https://graph.microsoft.com/v1.0/me/mailFolders",
            params={"$top": 20},
            headers={"Authorization": f"Bearer {access}"},
        )
        if res.status_code == 200:
            for folder in res.json().get("value", []):
                items.append({"id": folder["id"], "label": folder.get("displayName", "Folder"), "type": "mailbox"})
    if not items:
        items.append({"id": "inbox", "label": "Outlook mailbox", "type": "mailbox", "selected": True})
    return {"connected": True, "account": account, "items": items}


def _meta_resources(access: str, account: str | None) -> dict:
    items: list[dict] = []
    with httpx.Client(timeout=15.0) as client:
        res = client.get(
            "https://graph.facebook.com/v18.0/me/accounts",
            params={"access_token": access, "fields": "id,name,instagram_business_account"},
        )
        if res.status_code == 200:
            for page in res.json().get("data", []):
                items.append({"id": page["id"], "label": page.get("name", "Page"), "type": "facebook_page"})
                ig = page.get("instagram_business_account")
                if ig and isinstance(ig, dict):
                    items.append({"id": ig.get("id", page["id"]), "label": f"Instagram — {page.get('name')}", "type": "instagram"})
    return {"connected": True, "account": account, "items": items}


def _notion_resources(access: str, account: str | None) -> dict:
    items: list[dict] = []
    with httpx.Client(timeout=15.0) as client:
        res = client.post(
            "https://api.notion.com/v1/search",
            json={"filter": {"value": "database", "property": "object"}},
            headers={"Authorization": f"Bearer {access}", "Notion-Version": "2022-06-28", "Content-Type": "application/json"},
        )
        if res.status_code == 200:
            for db in res.json().get("results", []):
                title = "Untitled"
                props = db.get("title") or []
                if props:
                    title = props[0].get("plain_text", title)
                items.append({"id": db["id"], "label": title, "type": "database"})
    return {"connected": True, "account": account, "items": items}


def _hubspot_resources(access: str, account: str | None, profile: dict) -> dict:
    return {
        "connected": True,
        "account": str(profile.get("hub_id") or account or "HubSpot"),
        "items": [
            {"id": "contacts", "label": "Contacts", "type": "crm_object", "selected": True},
            {"id": "deals", "label": "Deals", "type": "crm_object", "selected": True},
        ],
    }


def _selected_ids(db: Session, org_id: str, provider: str) -> set[str]:
    cfg = _cfg(db, org_id, provider)
    if not cfg:
        return set()
    return set(cfg.get("selected_resources") or [])


def save_selected_resources(db: Session, org_id: str, provider: str, selected_ids: list[str]) -> dict:
    row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).first()
    if not row or not row.config_json:
        return {"ok": False}
    try:
        cfg = json.loads(row.config_json)
    except json.JSONDecodeError:
        return {"ok": False}
    cfg["selected_resources"] = selected_ids
    row.config_json = json.dumps(cfg)
    db.commit()
    return {"ok": True, "selected": selected_ids}
