"""System health checks for Settings dashboard."""

from __future__ import annotations

import shutil
from datetime import datetime
from pathlib import Path

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.config import settings
from app.models import OrgIntegration, OrgWebhook, Organization
from app.services.google_oauth import google_oauth_configured, google_status
from app.services.llm import ollama_available
from app.services.org_config import OrgConfig
from app.services.scheduler import scheduler


def run_health_checks(db: Session, org_id: str) -> dict:
    org = db.get(Organization, org_id)
    cfg = OrgConfig(db, org) if org else None
    checks = []

    def add(name: str, ok: bool, detail: str = ""):
        checks.append({"name": name, "ok": ok, "detail": detail})

    try:
        db.execute(text("SELECT 1"))
        add("Database", True, "Connected")
    except Exception as e:
        add("Database", False, str(e))

    add("AI (cloud keys)", bool(cfg and (cfg.openai_key() or cfg.anthropic_key() or cfg.gemini_key())), "OpenAI / Anthropic / Gemini")
    add("Ollama (offline)", ollama_available(), settings.ollama_base_url)
    add("AI ready", bool(cfg and cfg.ai_ready()), "At least one LLM available")
    add("Voice (Sarvam)", bool(cfg and cfg.voice_ready()), "STT/TTS for meetings")

    uploads = Path(settings.uploads_dir)
    add("Uploads directory", uploads.exists() and uploads.is_dir(), str(uploads.resolve()))

    sched_ok = scheduler.running
    add("Background scheduler", sched_ok, "Standups & proactive ideas")
    add("Google OAuth configured", google_oauth_configured(), "Client ID + secret in .env")
    gs = google_status(db, org_id)
    add("Google Workspace connected", gs["connected"], gs.get("email") or "Connect in Settings → Integrations")

    integrations = db.query(OrgIntegration).filter(OrgIntegration.org_id == org_id).all()
    webhook = db.query(OrgWebhook).filter(OrgWebhook.org_id == org_id).first()

    disk = shutil.disk_usage(Path(settings.uploads_dir).parent if Path(settings.uploads_dir).exists() else Path("."))
    free_gb = round(disk.free / (1024**3), 1)

    return {
        "ok": all(c["ok"] for c in checks if c["name"] in ("Database", "AI ready")),
        "checkedAt": datetime.utcnow().isoformat(),
        "checks": checks,
        "integrations": [{"provider": i.provider, "status": i.status} for i in integrations],
        "webhook": {
            "enabled": bool(webhook and webhook.enabled),
            "outboundUrl": webhook.outbound_url if webhook else None,
            "inboundUrl": f"/api/v1/hooks/{webhook.inbound_token}" if webhook else None,
            "lastStatus": webhook.last_outbound_status if webhook else None,
            "lastAt": webhook.last_outbound_at.isoformat() if webhook and webhook.last_outbound_at else None,
        },
        "diskFreeGb": free_gb,
        "version": "2.0.0",
    }
