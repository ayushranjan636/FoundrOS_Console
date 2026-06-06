"""Unified OAuth 2.0 for third-party integrations (Slack, Microsoft, Meta, etc.)."""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Callable
from urllib.parse import urlencode

import httpx
from jose import jwt
from sqlalchemy.orm import Session

from app.config import settings
from app.models import OrgIntegration, uid
from app.services.google_oauth import (
    GOOGLE_PROVIDERS,
    build_authorization_url as google_auth_url,
    create_oauth_state as google_create_state,
    disconnect_google,
    exchange_code as google_exchange_code,
    fetch_user_email as google_fetch_email,
    google_oauth_configured,
    is_google_provider,
    save_google_connection,
)

OAUTH_PURPOSE = "platform_oauth"


@dataclass(frozen=True)
class OAuthPlatformDef:
    key: str
    label: str
    providers: frozenset[str]
    auth_url: str
    token_url: str
    scopes: tuple[str, ...]
    client_id_getter: Callable[[], str]
    client_secret_getter: Callable[[], str]
    redirect_path: str
    extra_auth_params: dict | None = None


def _redirect(platform_key: str) -> str:
    base = settings.api_public_url.rstrip("/")
    return f"{base}/api/v1/integrations/oauth/{platform_key}/callback"


def _zoho_oauth_urls() -> tuple[str, str]:
    base = settings.zoho_accounts_domain.rstrip("/")
    return f"{base}/oauth/v2/auth", f"{base}/oauth/v2/token"


_zoho_auth, _zoho_token = _zoho_oauth_urls()

PLATFORMS: dict[str, OAuthPlatformDef] = {
    "microsoft": OAuthPlatformDef(
        key="microsoft",
        label="Microsoft",
        providers=frozenset({"outlook"}),
        auth_url="https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
        token_url="https://login.microsoftonline.com/common/oauth2/v2.0/token",
        scopes=("openid", "email", "offline_access", "User.Read", "Mail.ReadWrite", "Mail.Send"),
        client_id_getter=lambda: settings.microsoft_client_id,
        client_secret_getter=lambda: settings.microsoft_client_secret,
        redirect_path="/api/v1/integrations/oauth/microsoft/callback",
    ),
    "slack": OAuthPlatformDef(
        key="slack",
        label="Slack",
        providers=frozenset({"slack"}),
        auth_url="https://slack.com/oauth/v2/authorize",
        token_url="https://slack.com/api/oauth.v2.access",
        scopes=("channels:read", "chat:write", "users:read", "team:read"),
        client_id_getter=lambda: settings.slack_client_id,
        client_secret_getter=lambda: settings.slack_client_secret,
        redirect_path="/api/v1/integrations/oauth/slack/callback",
    ),
    "notion": OAuthPlatformDef(
        key="notion",
        label="Notion",
        providers=frozenset({"notion"}),
        auth_url="https://api.notion.com/v1/oauth/authorize",
        token_url="https://api.notion.com/v1/oauth/token",
        scopes=(),
        client_id_getter=lambda: settings.notion_client_id,
        client_secret_getter=lambda: settings.notion_client_secret,
        redirect_path="/api/v1/integrations/oauth/notion/callback",
        extra_auth_params={"owner": "user"},
    ),
    "linkedin": OAuthPlatformDef(
        key="linkedin",
        label="LinkedIn",
        providers=frozenset({"linkedin"}),
        auth_url="https://www.linkedin.com/oauth/v2/authorization",
        token_url="https://www.linkedin.com/oauth/v2/accessToken",
        scopes=("openid", "profile", "email", "w_member_social"),
        client_id_getter=lambda: settings.linkedin_client_id,
        client_secret_getter=lambda: settings.linkedin_client_secret,
        redirect_path="/api/v1/integrations/oauth/linkedin/callback",
    ),
    "meta": OAuthPlatformDef(
        key="meta",
        label="Meta",
        providers=frozenset({"facebook", "instagram", "whatsapp_business"}),
        auth_url="https://www.facebook.com/v18.0/dialog/oauth",
        token_url="https://graph.facebook.com/v18.0/oauth/access_token",
        scopes=(
            "email",
            "pages_show_list",
            "pages_read_engagement",
            "instagram_basic",
            "whatsapp_business_management",
        ),
        client_id_getter=lambda: settings.meta_app_id,
        client_secret_getter=lambda: settings.meta_app_secret,
        redirect_path="/api/v1/integrations/oauth/meta/callback",
    ),
    "stripe": OAuthPlatformDef(
        key="stripe",
        label="Stripe",
        providers=frozenset({"stripe"}),
        auth_url="https://connect.stripe.com/oauth/authorize",
        token_url="https://connect.stripe.com/oauth/token",
        scopes=("read_write",),
        client_id_getter=lambda: settings.stripe_client_id,
        client_secret_getter=lambda: settings.stripe_client_secret,
        redirect_path="/api/v1/integrations/oauth/stripe/callback",
        extra_auth_params={"response_type": "code"},
    ),
    "zoho": OAuthPlatformDef(
        key="zoho",
        label="Zoho",
        providers=frozenset({"zoho_mail", "zoho_crm"}),
        auth_url=_zoho_auth,
        token_url=_zoho_token,
        scopes=("ZohoMail.messages.ALL", "ZohoMail.accounts.READ", "ZohoCRM.modules.ALL"),
        client_id_getter=lambda: settings.zoho_client_id,
        client_secret_getter=lambda: settings.zoho_client_secret,
        redirect_path="/api/v1/integrations/oauth/zoho/callback",
        extra_auth_params={"access_type": "offline", "prompt": "consent"},
    ),
    "hubspot": OAuthPlatformDef(
        key="hubspot",
        label="HubSpot",
        providers=frozenset({"hubspot"}),
        auth_url="https://app.hubspot.com/oauth/authorize",
        token_url="https://api.hubapi.com/oauth/v1/token",
        scopes=("crm.objects.contacts.read", "crm.objects.deals.read"),
        client_id_getter=lambda: settings.hubspot_client_id,
        client_secret_getter=lambda: settings.hubspot_client_secret,
        redirect_path="/api/v1/integrations/oauth/hubspot/callback",
    ),
    "twitter": OAuthPlatformDef(
        key="twitter",
        label="X (Twitter)",
        providers=frozenset({"twitter"}),
        auth_url="https://twitter.com/i/oauth2/authorize",
        token_url="https://api.twitter.com/2/oauth2/token",
        scopes=("tweet.read", "tweet.write", "users.read", "offline.access"),
        client_id_getter=lambda: settings.twitter_client_id,
        client_secret_getter=lambda: settings.twitter_client_secret,
        redirect_path="/api/v1/integrations/oauth/twitter/callback",
        extra_auth_params={"code_challenge": "challenge", "code_challenge_method": "plain"},
    ),
}

# YouTube uses Google OAuth (same app, extra scope handled in google_oauth if needed)
YOUTUBE_PROVIDER = "youtube"

# API-key integrations (no OAuth redirect — user pastes keys in modal)
API_KEY_PROVIDERS = frozenset({"razorpay"})

_PROVIDER_TO_PLATFORM: dict[str, str] = {}
for _pdef in PLATFORMS.values():
    for _prov in _pdef.providers:
        _PROVIDER_TO_PLATFORM[_prov] = _pdef.key


def platform_for_provider(provider: str) -> str | None:
    if is_google_provider(provider) or provider == YOUTUBE_PROVIDER:
        return "google"
    return _PROVIDER_TO_PLATFORM.get(provider)


def oauth_configured_for_provider(provider: str) -> bool:
    if is_google_provider(provider) or provider == YOUTUBE_PROVIDER:
        return google_oauth_configured()
    if provider in API_KEY_PROVIDERS:
        return True
    platform = platform_for_provider(provider)
    if not platform or platform == "google":
        return False
    pdef = PLATFORMS.get(platform)
    if not pdef:
        return False
    return bool(pdef.client_id_getter() and pdef.client_secret_getter())


def platform_configured(platform_key: str) -> bool:
    if platform_key == "google":
        return google_oauth_configured()
    pdef = PLATFORMS.get(platform_key)
    if not pdef:
        return False
    return bool(pdef.client_id_getter() and pdef.client_secret_getter())


def create_state(org_id: str, user_id: str, platform: str, provider: str) -> str:
    payload = {
        "org_id": org_id,
        "user_id": user_id,
        "platform": platform,
        "provider": provider,
        "purpose": OAUTH_PURPOSE,
        "exp": datetime.utcnow() + timedelta(minutes=15),
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm="HS256")


def parse_state(state: str) -> dict | None:
    try:
        data = jwt.decode(state, settings.jwt_secret, algorithms=["HS256"])
        if data.get("purpose") != OAUTH_PURPOSE:
            return None
        return data
    except Exception:
        return None


def build_connect_url(org_id: str, user_id: str, provider: str) -> str | None:
    platform = platform_for_provider(provider)
    if not platform:
        return None
    if platform == "google":
        if not google_oauth_configured():
            return None
        state = google_create_state(org_id, user_id)
        return google_auth_url(state)
    pdef = PLATFORMS.get(platform)
    if not pdef or not platform_configured(platform):
        return None
    state = create_state(org_id, user_id, platform, provider)
    params = {
        "client_id": pdef.client_id_getter(),
        "redirect_uri": _redirect(platform),
        "response_type": "code",
        "state": state,
    }
    if pdef.scopes:
        params["scope"] = " ".join(pdef.scopes)
    if pdef.extra_auth_params:
        params.update(pdef.extra_auth_params)
    return f"{pdef.auth_url}?{urlencode(params)}"


def _token_payload(platform: str, token_data: dict, profile: dict) -> dict:
    expires_in = int(token_data.get("expires_in", 3600))
    return {
        "platform": platform,
        "access_token": token_data.get("access_token"),
        "refresh_token": token_data.get("refresh_token"),
        "expires_at": (datetime.utcnow() + timedelta(seconds=expires_in)).isoformat(),
        "profile": profile,
        "connected_at": datetime.utcnow().isoformat(),
        "raw": {k: v for k, v in token_data.items() if k not in ("access_token", "refresh_token")},
    }


def _exchange(platform_key: str, code: str) -> dict:
    pdef = PLATFORMS[platform_key]
    data = {
        "code": code,
        "client_id": pdef.client_id_getter(),
        "client_secret": pdef.client_secret_getter(),
        "redirect_uri": _redirect(platform_key),
        "grant_type": "authorization_code",
    }
    with httpx.Client(timeout=30.0) as client:
        if platform_key == "slack":
            res = client.post(pdef.token_url, data=data)
        elif platform_key == "notion":
            res = client.post(
                pdef.token_url,
                json={
                    "grant_type": "authorization_code",
                    "code": code,
                    "redirect_uri": _redirect(platform_key),
                },
                auth=(pdef.client_id_getter(), pdef.client_secret_getter()),
            )
        else:
            res = client.post(pdef.token_url, data=data, headers={"Content-Type": "application/x-www-form-urlencoded"})
        res.raise_for_status()
        body = res.json()
        if body.get("error"):
            desc = body.get("error_description") or body.get("error")
            raise ValueError(str(desc))
        if not body.get("access_token"):
            raise ValueError("OAuth response missing access_token")
        return body


def _fetch_profile(platform_key: str, token_data: dict) -> dict:
    access = token_data.get("access_token", "")
    if not access:
        return {}
    with httpx.Client(timeout=15.0) as client:
        if platform_key == "microsoft":
            r = client.get("https://graph.microsoft.com/v1.0/me", headers={"Authorization": f"Bearer {access}"})
            r.raise_for_status()
            d = r.json()
            return {"email": d.get("mail") or d.get("userPrincipalName"), "name": d.get("displayName"), "id": d.get("id")}
        if platform_key == "slack":
            return {
                "team": token_data.get("team", {}).get("name"),
                "team_id": token_data.get("team", {}).get("id"),
                "email": token_data.get("authed_user", {}).get("id"),
            }
        if platform_key == "notion":
            return {"workspace": token_data.get("workspace_name"), "id": token_data.get("workspace_id")}
        if platform_key == "linkedin":
            r = client.get("https://api.linkedin.com/v2/userinfo", headers={"Authorization": f"Bearer {access}"})
            if r.status_code == 200:
                d = r.json()
                return {"email": d.get("email"), "name": d.get("name"), "id": d.get("sub")}
            return {}
        if platform_key == "meta":
            r = client.get(
                "https://graph.facebook.com/v18.0/me",
                params={"fields": "id,name,email", "access_token": access},
            )
            if r.status_code == 200:
                return r.json()
            return {}
        if platform_key == "stripe":
            return {"account_id": token_data.get("stripe_user_id"), "livemode": token_data.get("livemode")}
        if platform_key == "zoho":
            return _fetch_zoho_profile(token_data)
        if platform_key == "hubspot":
            return {"hub_id": token_data.get("hub_id"), "hub_domain": token_data.get("hub_domain")}
        if platform_key == "twitter":
            r = client.get(
                "https://api.twitter.com/2/users/me",
                headers={"Authorization": f"Bearer {access}"},
            )
            if r.status_code == 200:
                d = r.json().get("data", {})
                return {"name": d.get("name"), "username": d.get("username"), "id": d.get("id")}
            return {}
    return {}


def _zoho_mail_host(api_domain: str) -> str:
    d = (api_domain or "").lower()
    if "zoho.eu" in d or "zohoapis.eu" in d:
        return "https://mail.zoho.eu"
    if "zoho.in" in d or "zohoapis.in" in d or ("zoho" in d and ".in" in d):
        return "https://mail.zoho.in"
    if "zoho.com.au" in d or "zohoapis.com.au" in d:
        return "https://mail.zoho.com.au"
    return "https://mail.zoho.com"


def _fetch_zoho_profile(token_data: dict) -> dict:
    access = token_data.get("access_token", "")
    api_domain = token_data.get("api_domain") or "https://accounts.zoho.com"
    profile: dict = {"api_domain": api_domain}
    if not access:
        return profile
    mail_host = _zoho_mail_host(api_domain)
    try:
        with httpx.Client(timeout=15.0) as client:
            res = client.get(
                f"{mail_host}/api/accounts",
                headers={"Authorization": f"Zoho-oauthtoken {access}"},
            )
            if res.status_code == 200:
                accounts = res.json().get("data") or []
                if accounts:
                    acc = accounts[0]
                    profile["account_id"] = acc.get("accountId") or acc.get("account_id")
                    profile["email"] = acc.get("primaryEmailAddress") or acc.get("emailAddress")
    except Exception:
        pass
    return profile


def save_platform_connection(db: Session, org_id: str, platform_key: str, token_data: dict, profile: dict):
    if not token_data.get("access_token"):
        raise ValueError("OAuth did not return an access token")
    pdef = PLATFORMS[platform_key]
    payload = _token_payload(platform_key, token_data, profile)
    config = json.dumps(payload)
    for provider in pdef.providers:
        row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).first()
        if not row:
            row = OrgIntegration(id=uid(), org_id=org_id, provider=provider)
            db.add(row)
        row.status = "connected"
        row.config_json = config
    db.commit()


def save_api_key_connection(db: Session, org_id: str, provider: str, keys: dict):
    row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).first()
    if not row:
        row = OrgIntegration(id=uid(), org_id=org_id, provider=provider)
        db.add(row)
    row.status = "connected"
    row.config_json = json.dumps(
        {
            "type": "api_key",
            "keys": keys,
            "connected_at": datetime.utcnow().isoformat(),
        }
    )
    db.commit()


def disconnect_provider(db: Session, org_id: str, provider: str):
    if is_google_provider(provider) or provider == YOUTUBE_PROVIDER:
        disconnect_google(db, org_id)
        return
    platform = platform_for_provider(provider)
    if platform and platform != "google":
        pdef = PLATFORMS[platform]
        rows = db.query(OrgIntegration).filter(
            OrgIntegration.org_id == org_id,
            OrgIntegration.provider.in_(list(pdef.providers)),
        ).all()
    else:
        rows = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).all()
    for row in rows:
        row.status = "disconnected"
        row.config_json = None
    db.commit()


def integration_meta(db: Session, org_id: str, provider: str) -> dict:
    row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id, OrgIntegration.provider == provider).first()
    if not row:
        return {"status": "disconnected", "account": None, "connectedAt": None}
    if is_google_provider(provider):
        from app.services.google_oauth import google_status

        gs = google_status(db, org_id)
        return {
            "status": "connected" if gs["connected"] else "disconnected",
            "account": gs.get("email"),
            "connectedAt": gs.get("connectedAt"),
        }
    status = row.status or "disconnected"
    account = None
    connected_at = None
    if row.config_json and status == "connected":
        try:
            cfg = json.loads(row.config_json)
            if cfg.get("type") != "api_key" and not cfg.get("access_token"):
                status = "disconnected"
            else:
                profile = cfg.get("profile") or {}
                account = profile.get("email") or profile.get("name") or profile.get("username") or profile.get("team")
                connected_at = cfg.get("connected_at")
        except json.JSONDecodeError:
            pass
    return {"status": status, "account": account, "connectedAt": connected_at}


def connect_google_callback(db: Session, org_id: str, code: str) -> str:
    tokens = google_exchange_code(code)
    email = google_fetch_email(tokens["access_token"])
    save_google_connection(db, org_id, tokens, email)
    return email
