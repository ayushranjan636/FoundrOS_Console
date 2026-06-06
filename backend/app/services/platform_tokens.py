"""Refresh and return OAuth access tokens for platform integrations."""

from __future__ import annotations

import json
from datetime import datetime, timedelta

import httpx
from sqlalchemy.orm import Session

from app.models import OrgIntegration
from app.services.google_oauth import get_google_credentials
from app.services.platform_oauth import PLATFORMS


def _zoho_mail_host(api_domain: str) -> str:
    d = (api_domain or "").lower()
    if "zoho.eu" in d or "zohoapis.eu" in d:
        return "https://mail.zoho.eu"
    if "zoho.in" in d or "zohoapis.in" in d or ("zoho" in d and ".in" in d):
        return "https://mail.zoho.in"
    if "zoho.com.au" in d or "zohoapis.com.au" in d:
        return "https://mail.zoho.com.au"
    return "https://mail.zoho.com"


def get_outlook_credentials(db: Session, org_id: str) -> dict | None:
    row = (
        db.query(OrgIntegration)
        .filter(
            OrgIntegration.org_id == org_id,
            OrgIntegration.provider == "outlook",
            OrgIntegration.status == "connected",
        )
        .first()
    )
    if not row or not row.config_json:
        return None
    try:
        cfg = json.loads(row.config_json)
    except json.JSONDecodeError:
        return None
    access = cfg.get("access_token")
    refresh = cfg.get("refresh_token")
    expires_at = cfg.get("expires_at")
    profile = cfg.get("profile") or {}
    email = profile.get("email")

    if expires_at and refresh:
        try:
            exp = datetime.fromisoformat(expires_at)
            if datetime.utcnow() >= exp - timedelta(minutes=5):
                pdef = PLATFORMS["microsoft"]
                with httpx.Client(timeout=30.0) as client:
                    res = client.post(
                        pdef.token_url,
                        data={
                            "client_id": pdef.client_id_getter(),
                            "client_secret": pdef.client_secret_getter(),
                            "refresh_token": refresh,
                            "grant_type": "refresh_token",
                        },
                        headers={"Content-Type": "application/x-www-form-urlencoded"},
                    )
                    res.raise_for_status()
                    data = res.json()
                access = data.get("access_token", access)
                cfg["access_token"] = access
                cfg["expires_at"] = (
                    datetime.utcnow() + timedelta(seconds=int(data.get("expires_in", 3600)))
                ).isoformat()
                row.config_json = json.dumps(cfg)
                db.commit()
        except Exception:
            pass

    if not access:
        return None
    return {"access_token": access, "email": email}


def get_zoho_credentials(db: Session, org_id: str) -> dict | None:
    row = (
        db.query(OrgIntegration)
        .filter(
            OrgIntegration.org_id == org_id,
            OrgIntegration.provider == "zoho_mail",
            OrgIntegration.status == "connected",
        )
        .first()
    )
    if not row or not row.config_json:
        return None
    try:
        cfg = json.loads(row.config_json)
    except json.JSONDecodeError:
        return None
    access = cfg.get("access_token")
    refresh = cfg.get("refresh_token")
    expires_at = cfg.get("expires_at")
    raw = cfg.get("raw") or {}
    api_domain = raw.get("api_domain") or "https://accounts.zoho.com"

    if expires_at and refresh:
        try:
            exp = datetime.fromisoformat(expires_at)
            if datetime.utcnow() >= exp - timedelta(minutes=5):
                pdef = PLATFORMS["zoho"]
                with httpx.Client(timeout=30.0) as client:
                    res = client.post(
                        pdef.token_url,
                        data={
                            "client_id": pdef.client_id_getter(),
                            "client_secret": pdef.client_secret_getter(),
                            "refresh_token": refresh,
                            "grant_type": "refresh_token",
                        },
                        headers={"Content-Type": "application/x-www-form-urlencoded"},
                    )
                    res.raise_for_status()
                    data = res.json()
                access = data.get("access_token", access)
                cfg["access_token"] = access
                cfg["expires_at"] = (
                    datetime.utcnow() + timedelta(seconds=int(data.get("expires_in", 3600)))
                ).isoformat()
                row.config_json = json.dumps(cfg)
                db.commit()
        except Exception:
            pass

    if not access:
        return None
    profile = cfg.get("profile") or {}
    mail_host = _zoho_mail_host(raw.get("api_domain") or profile.get("api_domain") or api_domain)
    return {
        "access_token": access,
        "mail_api_base": mail_host,
        "account_id": profile.get("account_id"),
        "from_email": profile.get("email"),
    }


def connected_mail_provider(db: Session, org_id: str) -> str | None:
    return prefer_office_mail_provider(db, org_id)


def prefer_office_mail_provider(db: Session, org_id: str) -> str | None:
    """Prefer Zoho/Outlook office mail over personal Gmail."""
    if get_zoho_credentials(db, org_id):
        return "zoho_mail"
    if get_outlook_credentials(db, org_id):
        return "outlook"
    if get_google_credentials(db, org_id):
        return "gmail"
    return None


def connected_mail_from_address(db: Session, org_id: str) -> str | None:
    """Best-effort from-address for the connected office mailbox."""
    provider = prefer_office_mail_provider(db, org_id)
    if provider == "zoho_mail":
        creds = get_zoho_credentials(db, org_id)
        if creds:
            return creds.get("from_email")
    if provider == "gmail":
        creds = get_google_credentials(db, org_id)
        if creds:
            return creds.get("email")
    if provider == "outlook":
        creds = get_outlook_credentials(db, org_id)
        if creds:
            return creds.get("email")
    return None
