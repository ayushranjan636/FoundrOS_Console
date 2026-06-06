"""Push alerts to Slack / WhatsApp webhook URLs configured on the org."""

from __future__ import annotations

import json
import logging

import httpx
from sqlalchemy.orm import Session

from app.models import OrgWebhook

log = logging.getLogger("foundros.external_notify")


def ping_founders(db: Session, org_id: str, title: str, body: str, href: str = "") -> bool:
    row = db.query(OrgWebhook).filter(OrgWebhook.org_id == org_id, OrgWebhook.enabled == True).first()  # noqa: E712
    if not row or not row.outbound_url:
        return False
    text = f"*{title}*\n{body[:500]}"
    if href:
        text += f"\n{href}"
    payload = {"text": text, "title": title, "body": body, "href": href}
    try:
        with httpx.Client(timeout=8.0) as client:
            res = client.post(
                row.outbound_url,
                json=payload,
                headers={"Content-Type": "application/json"},
            )
        return res.status_code < 400
    except Exception as exc:
        log.warning("external notify failed org=%s: %s", org_id, exc)
        return False
