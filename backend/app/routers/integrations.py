import json
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import get_org_context
from app.models import OrgIntegration
from app.services.google_oauth import (
    GOOGLE_PROVIDERS,
    disconnect_google,
    exchange_code as google_exchange_code,
    fetch_user_email as google_fetch_email,
    google_oauth_configured,
    google_status,
    is_google_provider,
    parse_oauth_state as parse_google_state,
    save_google_connection,
)
from app.services.google_workspace import list_recent_drive_files, test_connection
from app.services.health import run_health_checks
from app.services.integration_catalog import ALLOWED_PROVIDERS, CATEGORY_LABELS, INTEGRATION_CATALOG
from app.services.integration_resources import list_resources, save_selected_resources
from app.services.notifications import push_notification
from app.services.org_config import can_manage_org
from app.services.platform_oauth import (
    API_KEY_PROVIDERS,
    PLATFORMS,
    build_connect_url,
    connect_google_callback,
    disconnect_provider,
    integration_meta,
    oauth_configured_for_provider,
    parse_state,
    platform_configured,
    platform_for_provider,
    save_api_key_connection,
    save_platform_connection,
)
from app.services.platform_oauth import _exchange, _fetch_profile
from app.services.webhooks import DEFAULT_EVENTS, dispatch_webhook, get_or_create_webhook

router = APIRouter(prefix="/workspace/integrations", tags=["integrations"])
oauth_public = APIRouter(prefix="/integrations/oauth", tags=["oauth-callbacks"])
google_public = APIRouter(prefix="/integrations/google", tags=["google-oauth"])


class WebhookSettingsIn(BaseModel):
    outboundUrl: str | None = None
    outboundSecret: str | None = None
    enabled: bool | None = None
    events: list[str] | None = None


class ApiKeyConnectIn(BaseModel):
    keyId: str
    keySecret: str | None = None


class ResourceSelectIn(BaseModel):
    selectedIds: list[str]


def _settings_redirect(params: str = "") -> str:
    base = f"{settings.frontend_url.rstrip('/')}/settings?tab=integrations"
    return f"{base}&{params}" if params else base


def _enriched_catalog(db: Session, org_id: str) -> list[dict]:
    out = []
    for item in INTEGRATION_CATALOG:
        provider = item["provider"]
        meta = integration_meta(db, org_id, provider)
        out.append(
            {
                **item,
                "oauthConfigured": oauth_configured_for_provider(provider),
                "connectType": "api_key" if provider in API_KEY_PROVIDERS else "oauth",
                "status": meta["status"],
                "account": meta.get("account"),
                "connectedAt": meta.get("connectedAt"),
            }
        )
    return out


def _integration_list(db: Session, org_id: str) -> list[dict]:
    gs = google_status(db, org_id)
    out = []
    for provider in ALLOWED_PROVIDERS:
        meta = integration_meta(db, org_id, provider)
        status = meta["status"]
        if is_google_provider(provider) and gs["connected"]:
            status = "connected"
        out.append({"provider": provider, "status": status, "account": meta.get("account")})
    return out


@router.get("")
def list_integrations(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    wh = get_or_create_webhook(db, org.id)
    gs = google_status(db, org.id)
    return {
        "catalog": _enriched_catalog(db, org.id),
        "categories": CATEGORY_LABELS,
        "integrations": _integration_list(db, org.id),
        "google": {
            "oauthConfigured": google_oauth_configured(),
            "connected": gs["connected"],
            "email": gs.get("email"),
            "redirectUri": settings.google_redirect_uri if google_oauth_configured() else None,
            "products": list(GOOGLE_PROVIDERS),
        },
        "platforms": {
            key: {"label": pdef.label, "configured": platform_configured(key), "providers": list(pdef.providers)}
            for key, pdef in PLATFORMS.items()
        },
        "webhook": {
            "enabled": wh.enabled,
            "outboundUrl": wh.outbound_url or "",
            "outboundSecretSet": bool(wh.outbound_secret),
            "inboundUrl": f"/api/v1/hooks/{wh.inbound_token}",
            "events": json.loads(wh.events_json or "[]") or DEFAULT_EVENTS,
            "lastStatus": wh.last_outbound_status,
            "lastAt": wh.last_outbound_at.isoformat() if wh.last_outbound_at else None,
        },
    }


@router.get("/google/authorize")
def google_authorize(ctx=Depends(get_org_context)):
    user, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    url = build_connect_url(org.id, user.id, "gmail")
    if not url:
        raise HTTPException(400, "Google OAuth not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env")
    return {"authUrl": url}


@router.post("/google/disconnect")
def google_disconnect(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    disconnect_google(db, org.id)
    return {"ok": True}


@router.get("/google/status")
def google_connection_status(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    gs = google_status(db, org.id)
    test = test_connection(db, org.id) if gs["connected"] else {"ok": False}
    files = list_recent_drive_files(db, org.id) if gs["connected"] else []
    return {**gs, "test": test, "recentFiles": files}


@router.post("/{provider}/connect")
def connect_integration(provider: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    if provider not in ALLOWED_PROVIDERS:
        raise HTTPException(400, "Unknown integration")

    if provider in API_KEY_PROVIDERS:
        return {"ok": True, "status": "needs_api_key", "connectType": "api_key"}

    if not oauth_configured_for_provider(provider):
        raise HTTPException(
            400,
            f"OAuth for {provider} is not configured on the server. Add credentials to backend/.env — see INTEGRATIONS.md",
        )

    url = build_connect_url(org.id, user.id, provider)
    if not url:
        raise HTTPException(400, "Could not build OAuth URL")
    return {"ok": True, "authUrl": url, "status": "redirect", "connectType": "oauth"}


@router.post("/{provider}/api-key")
def connect_api_key(provider: str, body: ApiKeyConnectIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    if provider not in API_KEY_PROVIDERS:
        raise HTTPException(400, "This integration uses OAuth, not API keys")
    if not body.keyId.strip():
        raise HTTPException(400, "Key ID required")
    save_api_key_connection(db, org.id, provider, {"key_id": body.keyId.strip(), "key_secret": (body.keySecret or "").strip()})
    push_notification(db, org.id, "integration", f"{provider} connected", "API key saved", href="/settings")
    return {"ok": True, "status": "connected"}


@router.post("/{provider}/disconnect")
def disconnect_integration(provider: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    if provider not in ALLOWED_PROVIDERS:
        raise HTTPException(400, "Unknown integration")
    disconnect_provider(db, org.id, provider)
    return {"ok": True}


@router.get("/{provider}/resources")
def integration_resources(provider: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    if provider not in ALLOWED_PROVIDERS:
        raise HTTPException(400, "Unknown integration")
    return list_resources(db, org.id, provider)


@router.post("/{provider}/resources")
def select_integration_resources(provider: str, body: ResourceSelectIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    if provider not in ALLOWED_PROVIDERS:
        raise HTTPException(400, "Unknown integration")
    if is_google_provider(provider):
        # Google stores selection on gmail row config
        row = db.query(OrgIntegration).filter(OrgIntegration.org_id == org.id, OrgIntegration.provider == "gmail").first()
        if row and row.config_json:
            try:
                cfg = json.loads(row.config_json)
                cfg["selected_resources"] = body.selectedIds
                row.config_json = json.dumps(cfg)
                for gp in GOOGLE_PROVIDERS:
                    r = db.query(OrgIntegration).filter(OrgIntegration.org_id == org.id, OrgIntegration.provider == gp).first()
                    if r:
                        r.config_json = row.config_json
                db.commit()
            except json.JSONDecodeError:
                pass
        return {"ok": True, "selected": body.selectedIds}
    return save_selected_resources(db, org.id, provider, body.selectedIds)


@oauth_public.get("/{platform}/callback")
def platform_oauth_callback(
    platform: str,
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
):
    if platform not in PLATFORMS:
        return RedirectResponse(_settings_redirect(f"integration=error&reason=unknown_platform"))
    if error:
        return RedirectResponse(_settings_redirect(f"integration={platform}&status=error&reason={quote(error)}"))
    if not code or not state:
        return RedirectResponse(_settings_redirect(f"integration={platform}&status=error&reason=missing_code"))
    parsed = parse_state(state)
    if not parsed or parsed.get("platform") != platform:
        return RedirectResponse(_settings_redirect(f"integration={platform}&status=error&reason=invalid_state"))
    try:
        token_data = _exchange(platform, code)
        profile = _fetch_profile(platform, token_data)
        save_platform_connection(db, parsed["org_id"], platform, token_data, profile)
        provider = parsed.get("provider") or next(iter(PLATFORMS[platform].providers))
        account = profile.get("email") or profile.get("name") or profile.get("username") or profile.get("team") or ""
        push_notification(
            db,
            parsed["org_id"],
            "integration",
            f"{PLATFORMS[platform].label} connected",
            account or "Account linked",
            href="/settings",
        )
    except Exception as exc:
        return RedirectResponse(_settings_redirect(f"integration={platform}&status=error&reason={quote(str(exc)[:160])}"))
    return RedirectResponse(
        _settings_redirect(f"integration={provider}&status=connected&account={quote(account)}&picker=1")
    )


@google_public.get("/callback")
def google_oauth_callback(code: str | None = None, state: str | None = None, error: str | None = None, db: Session = Depends(get_db)):
    if error:
        return RedirectResponse(_settings_redirect(f"google=error&reason={quote(error)}"))
    if not code or not state:
        return RedirectResponse(_settings_redirect("google=error&reason=missing_code"))
    parsed = parse_google_state(state)
    if not parsed:
        return RedirectResponse(_settings_redirect("google=error&reason=invalid_state"))
    try:
        email = connect_google_callback(db, parsed["org_id"], code)
        push_notification(db, parsed["org_id"], "integration", "Google connected", f"Signed in as {email}", href="/settings")
    except Exception:
        return RedirectResponse(_settings_redirect("google=error&reason=token_exchange"))
    return RedirectResponse(_settings_redirect(f"google=connected&email={quote(email or '')}&picker=gmail"))


@router.post("/webhook")
def save_webhook(body: WebhookSettingsIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    wh = get_or_create_webhook(db, org.id)
    if body.outboundUrl is not None:
        wh.outbound_url = body.outboundUrl.strip() or None
    if body.outboundSecret is not None and body.outboundSecret.strip():
        wh.outbound_secret = body.outboundSecret.strip()
    if body.enabled is not None:
        wh.enabled = body.enabled
    if body.events is not None:
        wh.events_json = json.dumps(body.events)
    db.commit()
    return {"ok": True}


@router.post("/webhook/test")
def test_webhook(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Admin only")
    result = dispatch_webhook(db, org.id, "webhook.test", {"message": "FoundrOS webhook test", "org": org.name})
    if not result:
        raise HTTPException(400, "Enable webhook and set outbound URL first")
    if result.get("status") != "ok":
        raise HTTPException(502, f"Webhook failed: {result}")
    return {"ok": True, **result}


@router.get("/health")
def integration_health(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    return run_health_checks(db, org.id)
