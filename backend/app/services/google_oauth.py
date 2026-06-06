"""Google OAuth 2.0 — Sheets, Docs, Drive, Gmail."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from urllib.parse import urlencode

import httpx
from jose import jwt
from sqlalchemy.orm import Session

from app.config import settings
from app.models import OrgIntegration, uid

GOOGLE_PROVIDERS = frozenset({"google_sheets", "google_docs", "google_drive", "gmail", "youtube"})
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v2/userinfo"
GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"

# One consent screen covers all Google Workspace products in FoundrOS.
GOOGLE_SCOPES = [
    "openid",
    "email",
    "profile",
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/documents",
    "https://www.googleapis.com/auth/drive.file",
    "https://www.googleapis.com/auth/gmail.compose",
    "https://www.googleapis.com/auth/gmail.readonly",
    "https://www.googleapis.com/auth/gmail.send",
    "https://www.googleapis.com/auth/youtube.readonly",
    "https://www.googleapis.com/auth/calendar.readonly",
]


def google_oauth_configured() -> bool:
    return bool(settings.google_client_id and settings.google_client_secret and settings.google_redirect_uri)


def is_google_provider(provider: str) -> bool:
    return provider in GOOGLE_PROVIDERS


def redirect_uri() -> str:
    return settings.google_redirect_uri.rstrip("/")


def create_oauth_state(org_id: str, user_id: str) -> str:
    payload = {
        "org_id": org_id,
        "user_id": user_id,
        "purpose": "google_oauth",
        "exp": datetime.utcnow() + timedelta(minutes=15),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def parse_oauth_state(state: str) -> dict | None:
    try:
        data = jwt.decode(state, settings.jwt_secret, algorithms=["HS256"])
        if data.get("purpose") != "google_oauth":
            return None
        return data
    except Exception:
        return None


def build_authorization_url(state: str) -> str:
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": redirect_uri(),
        "response_type": "code",
        "scope": " ".join(GOOGLE_SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "state": state,
        "include_granted_scopes": "true",
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_code(code: str) -> dict:
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": redirect_uri(),
                "grant_type": "authorization_code",
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        res.raise_for_status()
        return res.json()


def refresh_access_token(refresh_token: str) -> dict:
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "refresh_token": refresh_token,
                "grant_type": "refresh_token",
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        res.raise_for_status()
        return res.json()


def fetch_user_email(access_token: str) -> str:
    with httpx.Client(timeout=15.0) as client:
        res = client.get(GOOGLE_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
        res.raise_for_status()
        return res.json().get("email", "")


def _token_payload(token_data: dict, email: str) -> dict:
    expires_in = int(token_data.get("expires_in", 3600))
    return {
        "email": email,
        "access_token": token_data.get("access_token"),
        "refresh_token": token_data.get("refresh_token"),
        "expires_at": (datetime.utcnow() + timedelta(seconds=expires_in)).isoformat(),
        "scopes": GOOGLE_SCOPES,
        "connected_at": datetime.utcnow().isoformat(),
    }


def save_google_connection(db: Session, org_id: str, token_data: dict, email: str):
    existing = db.query(OrgIntegration).filter(
        OrgIntegration.org_id == org_id,
        OrgIntegration.provider == "gmail",
    ).first()
    prior_refresh = None
    if existing and existing.config_json:
        try:
            prior_refresh = json.loads(existing.config_json).get("refresh_token")
        except json.JSONDecodeError:
            pass
    if not token_data.get("refresh_token") and prior_refresh:
        token_data = {**token_data, "refresh_token": prior_refresh}
    payload = _token_payload(token_data, email)
    config = json.dumps(payload)
    for provider in GOOGLE_PROVIDERS:
        row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).first()
        if not row:
            row = OrgIntegration(id=uid(), org_id=org_id, provider=provider)
            db.add(row)
        row.status = "connected"
        row.config_json = config
    db.commit()


def disconnect_google(db: Session, org_id: str):
    rows = db.query(OrgIntegration).filter(
        OrgIntegration.org_id == org_id,
        OrgIntegration.provider.in_(list(GOOGLE_PROVIDERS)),
    ).all()
    for row in rows:
        try:
            cfg = json.loads(row.config_json or "{}")
            token = cfg.get("access_token")
            if token:
                with httpx.Client(timeout=10.0) as client:
                    client.post(GOOGLE_REVOKE_URL, params={"token": token})
        except Exception:
            pass
        row.status = "disconnected"
        row.config_json = None
    db.commit()


def google_status(db: Session, org_id: str) -> dict:
    row = db.query(OrgIntegration).filter(
        OrgIntegration.org_id == org_id,
        OrgIntegration.provider == "gmail",
    ).first()
    if not row or row.status != "connected":
        return {"connected": False, "email": None}
    try:
        cfg = json.loads(row.config_json or "{}")
    except json.JSONDecodeError:
        return {"connected": False, "email": None}
    return {"connected": True, "email": cfg.get("email"), "connectedAt": cfg.get("connected_at")}


def get_google_credentials(db: Session, org_id: str) -> dict | None:
    row = db.query(OrgIntegration).filter(
        OrgIntegration.org_id == org_id,
        OrgIntegration.provider == "gmail",
        OrgIntegration.status == "connected",
    ).first()
    if not row or not row.config_json:
        return None
    try:
        cfg = json.loads(row.config_json)
    except json.JSONDecodeError:
        return None
    access = cfg.get("access_token")
    refresh = cfg.get("refresh_token")
    expires_at = cfg.get("expires_at")
    if expires_at:
        try:
            exp = datetime.fromisoformat(expires_at)
            if datetime.utcnow() >= exp - timedelta(minutes=5) and refresh:
                new_tokens = refresh_access_token(refresh)
                cfg["access_token"] = new_tokens.get("access_token", access)
                cfg["expires_at"] = (datetime.utcnow() + timedelta(seconds=int(new_tokens.get("expires_in", 3600)))).isoformat()
                save_google_connection(db, org_id, {**new_tokens, "refresh_token": refresh}, cfg.get("email", ""))
                access = cfg["access_token"]
        except Exception:
            pass
    if not access:
        return None
    return {"access_token": access, "email": cfg.get("email"), "refresh_token": refresh}
