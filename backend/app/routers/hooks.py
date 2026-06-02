import json

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.services.webhooks import handle_inbound

router = APIRouter(prefix="/hooks", tags=["hooks"])


class InboundWebhookIn(BaseModel):
    event: str | None = None
    message: str | None = None
    text: str | None = None


@router.post("/{token}")
async def inbound_webhook(token: str, request: Request, db: Session = Depends(get_db)):
    try:
        body = await request.json()
    except Exception:
        body = {}
    if not isinstance(body, dict):
        body = {"message": str(body)}
    try:
        result = handle_inbound(db, token, body)
        return result
    except ValueError as e:
        raise HTTPException(404, str(e))
