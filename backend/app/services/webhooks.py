"""Outbound and inbound webhooks."""

from __future__ import annotations

import hashlib
import hmac
import json
import logging
from datetime import datetime

import httpx
from sqlalchemy.orm import Session

from app.models import OrgWebhook, uid
from app.services.tools import log_activity

log = logging.getLogger("FoundrOS.webhooks")

DEFAULT_EVENTS = ["chat", "task", "standup", "meeting", "community", "webhook.test"]


def get_or_create_webhook(db: Session, org_id: str) -> OrgWebhook:
    row = db.query(OrgWebhook).filter(OrgWebhook.org_id == org_id).first()
    if not row:
        row = OrgWebhook(id=uid(), org_id=org_id, inbound_token=uid() + uid()[:8])
        db.add(row)
        db.commit()
        db.refresh(row)
    return row


def _sign(secret: str, body: bytes) -> str:
    return hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()


def dispatch_webhook(db: Session, org_id: str, event: str, payload: dict) -> dict | None:
    row = db.query(OrgWebhook).filter(OrgWebhook.org_id == org_id, OrgWebhook.enabled == True).first()  # noqa: E712
    if not row or not row.outbound_url:
        return None
    try:
        events = json.loads(row.events_json or "[]")
    except json.JSONDecodeError:
        events = DEFAULT_EVENTS
    if event not in events and event != "webhook.test":
        return None
    body = json.dumps({"event": event, "orgId": org_id, "ts": datetime.utcnow().isoformat(), "data": payload}).encode()
    headers = {"Content-Type": "application/json", "X-FoundrOS-Event": event}
    if row.outbound_secret:
        headers["X-FoundrOS-Signature"] = _sign(row.outbound_secret, body)
    try:
        with httpx.Client(timeout=10.0) as client:
            res = client.post(row.outbound_url, content=body, headers=headers)
        row.last_outbound_status = "ok" if res.status_code < 400 else f"error_{res.status_code}"
        row.last_outbound_at = datetime.utcnow()
        db.commit()
        return {"status": row.last_outbound_status, "code": res.status_code}
    except Exception as e:
        log.warning("webhook dispatch failed org=%s: %s", org_id, e)
        row.last_outbound_status = "error"
        row.last_outbound_at = datetime.utcnow()
        db.commit()
        return {"status": "error", "message": str(e)}


def handle_inbound(db: Session, token: str, body: dict) -> dict:
    row = db.query(OrgWebhook).filter(OrgWebhook.inbound_token == token).first()
    if not row:
        raise ValueError("Invalid webhook token")
    event = str(body.get("event") or "inbound.message")
    message = str(body.get("message") or body.get("text") or json.dumps(body)[:500])
    log_activity(db, row.org_id, "webhook", "External", message[:500], event)
    return {"ok": True, "orgId": row.org_id, "event": event}
