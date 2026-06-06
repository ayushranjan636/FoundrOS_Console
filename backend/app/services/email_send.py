"""Send email via connected Gmail, Outlook, or Zoho Mail."""

from __future__ import annotations

import base64
import json
import logging
from email.mime.text import MIMEText

import httpx
from sqlalchemy.orm import Session

from app.services.google_oauth import get_google_credentials
from app.services.platform_tokens import get_outlook_credentials, get_zoho_credentials

logger = logging.getLogger(__name__)


class EmailSendError(Exception):
    def __init__(self, message: str, provider: str | None = None):
        super().__init__(message)
        self.provider = provider


def send_org_email(
    db: Session,
    org_id: str,
    to: str,
    subject: str,
    body: str,
    *,
    prefer: str | None = None,
) -> dict:
    """Send using first available provider (gmail → outlook → zoho) unless prefer is set."""
    order = [prefer] if prefer else ["gmail", "outlook", "zoho_mail"]
    errors: list[str] = []
    for p in order:
        if not p:
            continue
        try:
            if p == "gmail":
                return _send_gmail(db, org_id, to, subject, body)
            if p == "outlook":
                return _send_outlook(db, org_id, to, subject, body)
            if p == "zoho_mail":
                return _send_zoho(db, org_id, to, subject, body)
        except EmailSendError as exc:
            errors.append(str(exc))
            logger.warning("Email send via %s failed: %s", p, exc)
    raise EmailSendError(
        "No mail integration could send. Connect Gmail or Zoho Mail in Settings → Integrations. "
        + ("; ".join(errors) if errors else ""),
    )


def _send_gmail(db: Session, org_id: str, to: str, subject: str, body: str) -> dict:
    creds = get_google_credentials(db, org_id)
    if not creds:
        raise EmailSendError("Gmail not connected.", "gmail")
    from_email = creds.get("email") or "me"
    msg = MIMEText(body, "plain", "utf-8")
    msg["To"] = to
    msg["From"] = from_email
    msg["Subject"] = subject
    raw = base64.urlsafe_b64encode(msg.as_bytes()).decode()
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
            json={"raw": raw},
            headers={"Authorization": f"Bearer {creds['access_token']}"},
        )
        if res.status_code == 403 and "insufficient" in res.text.lower():
            raise EmailSendError(
                "Gmail needs send permission — disconnect and reconnect Google in Settings.",
                "gmail",
            )
        res.raise_for_status()
        data = res.json()
    return {"provider": "gmail", "messageId": data.get("id"), "from": from_email}


def _send_outlook(db: Session, org_id: str, to: str, subject: str, body: str) -> dict:
    creds = get_outlook_credentials(db, org_id)
    if not creds:
        raise EmailSendError("Outlook not connected.", "outlook")
    payload = {
        "message": {
            "subject": subject,
            "body": {"contentType": "Text", "content": body},
            "toRecipients": [{"emailAddress": {"address": to}}],
        },
        "saveToSentItems": True,
    }
    with httpx.Client(timeout=30.0) as client:
        res = client.post(
            "https://graph.microsoft.com/v1.0/me/sendMail",
            json=payload,
            headers={"Authorization": f"Bearer {creds['access_token']}"},
        )
        res.raise_for_status()
    return {"provider": "outlook", "from": creds.get("email")}


def _send_zoho(db: Session, org_id: str, to: str, subject: str, body: str) -> dict:
    creds = get_zoho_credentials(db, org_id)
    if not creds:
        raise EmailSendError("Zoho Mail not connected.", "zoho_mail")
    base = creds["mail_api_base"]
    token = creds["access_token"]
    headers = {"Authorization": f"Zoho-oauthtoken {token}", "Content-Type": "application/json"}

    account_id = creds.get("account_id")
    from_address = creds.get("from_email")

    with httpx.Client(timeout=30.0) as client:
        if not account_id or not from_address:
            acc_res = client.get(f"{base}/api/accounts", headers=headers)
            if acc_res.status_code == 401:
                raise EmailSendError(
                    "Zoho Mail needs reconnect — missing accounts permission. "
                    "Settings → Integrations → Zoho Mail → Disconnect → Connect again.",
                    "zoho_mail",
                )
            acc_res.raise_for_status()
            accounts = acc_res.json().get("data") or acc_res.json().get("accounts") or []
            if not accounts:
                raise EmailSendError("No Zoho Mail account found.", "zoho_mail")
            account_id = accounts[0].get("accountId") or accounts[0].get("account_id")
            from_address = accounts[0].get("primaryEmailAddress") or accounts[0].get("emailAddress")

        payload = {
            "fromAddress": from_address,
            "toAddress": to,
            "subject": subject,
            "content": body,
            "mailFormat": "plaintext",
        }
        send_res = client.post(
            f"{base}/api/accounts/{account_id}/messages",
            headers=headers,
            content=json.dumps(payload),
        )
        if send_res.status_code >= 400:
            raise EmailSendError(f"Zoho send failed: {send_res.text[:200]}", "zoho_mail")
        send_res.raise_for_status()

    return {"provider": "zoho_mail", "from": from_address, "accountId": account_id}
