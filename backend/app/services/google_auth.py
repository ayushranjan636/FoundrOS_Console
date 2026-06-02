"""Google OAuth for user sign-in / sign-up (openid + profile only)."""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta
from urllib.parse import urlencode

import httpx
from jose import jwt
from sqlalchemy.orm import Session

from app.config import settings
from app.models import OrgMember, User, uid
from app.security import create_token, hash_password

from app.services.google_oauth import GOOGLE_AUTH_URL, GOOGLE_TOKEN_URL, GOOGLE_USERINFO_URL, google_oauth_configured

GOOGLE_AUTH_SCOPES = ["openid", "email", "profile"]


def google_auth_configured() -> bool:
    return google_oauth_configured()


def auth_redirect_uri() -> str:
    return settings.google_auth_redirect_uri.rstrip("/")


def create_google_auth_state(mode: str = "login") -> str:
    payload = {
        "purpose": "google_auth",
        "mode": mode,
        "exp": datetime.utcnow() + timedelta(minutes=15),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def parse_google_auth_state(state: str) -> dict | None:
    try:
        data = jwt.decode(state, settings.jwt_secret, algorithms=["HS256"])
        if data.get("purpose") != "google_auth":
            return None
        return data
    except Exception:
        return None


def build_auth_url(state: str) -> str:
    params = {
        "client_id": settings.google_client_id,
        "redirect_uri": auth_redirect_uri(),
        "response_type": "code",
        "scope": " ".join(GOOGLE_AUTH_SCOPES),
        "access_type": "online",
        "prompt": "select_account",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


def exchange_auth_code(code: str) -> dict:
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": settings.google_client_id,
                "client_secret": settings.google_client_secret,
                "redirect_uri": auth_redirect_uri(),
                "grant_type": "authorization_code",
            },
            headers={"Content-Type": "application/x-www-form-urlencoded"},
        )
        res.raise_for_status()
        return res.json()


def fetch_google_profile(access_token: str) -> dict:
    with httpx.Client(timeout=15.0) as client:
        res = client.get(GOOGLE_USERINFO_URL, headers={"Authorization": f"Bearer {access_token}"})
        res.raise_for_status()
        data = res.json()
    email = (data.get("email") or "").lower().strip()
    if not email:
        raise ValueError("Google account has no email")
    return {
        "google_id": str(data.get("id", "")),
        "email": email,
        "name": (data.get("name") or email.split("@")[0]).strip(),
        "picture": data.get("picture"),
    }


def find_or_create_google_user(db: Session, profile: dict) -> User:
    google_id = profile["google_id"]
    email = profile["email"]

    if google_id:
        user = db.query(User).filter(User.google_id == google_id).first()
        if user:
            return user

    user = db.query(User).filter(User.email == email).first()
    if user:
        if user.google_id and user.google_id != google_id:
            raise ValueError("This email is linked to a different Google account.")
        user.google_id = google_id or user.google_id
        if profile.get("name") and (not user.name or user.name == email.split("@")[0]):
            user.name = profile["name"]
        db.commit()
        db.refresh(user)
        return user

    user = User(
        id=uid(),
        name=profile["name"],
        email=email,
        google_id=google_id or None,
        password_hash=hash_password(secrets.token_urlsafe(32)),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def auth_token_response(db: Session, user: User) -> dict:
    membership = (
        db.query(OrgMember)
        .filter(OrgMember.user_id == user.id)
        .order_by(OrgMember.joined_at)
        .first()
    )
    org_id = membership.org_id if membership else None
    role = membership.role if membership else None
    token = create_token(user.id, org_id, role)
    return {
        "token": token,
        "user": {"id": user.id, "name": user.name, "email": user.email},
        "orgId": org_id,
    }
