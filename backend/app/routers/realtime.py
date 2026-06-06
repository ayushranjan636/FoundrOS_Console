"""WebSocket + REST for human collaboration: presence, calls, DMs."""

from __future__ import annotations

import json
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException, WebSocket, WebSocketDisconnect
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import SessionLocal, get_db
from app.deps import get_org_context, get_current_user
from app.models import DirectMessage, Notification, User, uid
from app.security import decode_token
from app.services.notifications import list_notifications, push_notification, unread_count
from app.services.realtime import hub

router = APIRouter(tags=["realtime"])


def _auth_ws(token: str) -> tuple[str, str, str, str]:
    payload = decode_token(token)
    if not payload or not payload.get("sub") or not payload.get("org_id"):
        raise HTTPException(401, "Invalid token")
    db = SessionLocal()
    try:
        user = db.get(User, payload["sub"])
        if not user:
            raise HTTPException(401, "User not found")
        return user.id, user.name, payload["org_id"], user.name
    finally:
        db.close()


@router.websocket("/ws")
async def websocket_endpoint(ws: WebSocket, token: str):
    await ws.accept()
    try:
        user_id, user_name, org_id, _ = _auth_ws(token)
    except HTTPException:
        await ws.close(code=4401)
        return

    await hub.connect(org_id, user_id, user_name, ws)
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except json.JSONDecodeError:
                continue
            event_type = msg.get("type", "")
            payload = msg.get("payload") or {}

            if event_type == "room.media":
                room_id = payload.get("roomId")
                if room_id:
                    await hub.update_room_media(
                        org_id,
                        user_id,
                        room_id,
                        cam_on=payload.get("camOn"),
                        mic_on=payload.get("micOn"),
                    )
            elif event_type.startswith("rtc."):
                to_user = payload.get("toUserId")
                if to_user:
                    payload["fromUserId"] = user_id
                    await hub.relay_to_user(org_id, to_user, event_type, payload)
            elif event_type == "ping":
                await hub.send(ws, "pong", {})
    except WebSocketDisconnect:
        pass
    finally:
        await hub.disconnect(org_id, user_id)


class RoomJoinIn(BaseModel):
    roomId: str
    title: str | None = None
    inviteUserIds: list[str] | None = None
    camOn: bool = False
    micOn: bool = False


@router.post("/realtime/rooms/join")
async def join_room(body: RoomJoinIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, _ = ctx
    payload = await hub.join_room(org.id, user.id, user.name, body.roomId, cam_on=body.camOn, mic_on=body.micOn)
    if body.inviteUserIds:
        for uid_target in body.inviteUserIds:
            if uid_target == user.id:
                continue
            call_id = uid()
            await hub.start_call(org.id, call_id, user.id, user.name, uid_target, body.roomId, kind="meeting")
            n = push_notification(
                db,
                org.id,
                "call",
                f"{user.name} invited you to a meeting",
                body.title or "Join the live room",
                href=f"/meeting?room={body.roomId}&incoming={call_id}",
                user_id=uid_target,
            )
            await hub.push_event(org.id, uid_target, "notification.new", {
                "id": n.id,
                "kind": n.kind,
                "title": n.title,
                "subtitle": n.body,
                "href": n.href,
            })
    return payload


class RoomLeaveIn(BaseModel):
    roomId: str


@router.post("/realtime/rooms/leave")
async def leave_room(body: RoomLeaveIn, ctx=Depends(get_org_context)):
    user, org, _ = ctx
    await hub.leave_room(org.id, user.id, body.roomId)
    return {"ok": True}


@router.get("/realtime/rooms/{room_id}")
async def room_state(room_id: str, ctx=Depends(get_org_context)):
    _, org, _ = ctx
    return hub.room_payload(room_id)


class CallInviteIn(BaseModel):
    toUserId: str
    kind: str = "direct"  # direct | meeting
    roomId: str | None = None


@router.post("/realtime/calls/invite")
async def invite_call(body: CallInviteIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, _ = ctx
    if body.toUserId == user.id:
        raise HTTPException(400, "Cannot call yourself.")
    target = db.get(User, body.toUserId)
    if not target:
        raise HTTPException(404, "User not found.")
    room_id = body.roomId or uid()
    call_id = uid()
    await hub.start_call(org.id, call_id, user.id, user.name, body.toUserId, room_id, kind=body.kind)
    n = push_notification(
        db,
        org.id,
        "call",
        f"{user.name} is calling you",
        "Tap to answer",
        href=f"/call/u/{user.id}?room={room_id}&incoming={call_id}",
        user_id=body.toUserId,
    )
    await hub.push_event(org.id, body.toUserId, "notification.new", {
        "id": n.id,
        "kind": n.kind,
        "title": n.title,
        "subtitle": n.body,
        "href": n.href,
    })
    return {"callId": call_id, "roomId": room_id}


class CallActionIn(BaseModel):
    callId: str


@router.post("/realtime/calls/accept")
async def accept_call(body: CallActionIn, ctx=Depends(get_org_context)):
    user, org, _ = ctx
    call = hub._calls.get(body.callId)
    if not call or call.to_user_id != user.id:
        raise HTTPException(404, "Call not found.")
    call.status = "active"
    await hub.send_user(org.id, call.from_user_id, "call.accepted", {
        "callId": body.callId,
        "roomId": call.room_id,
        "userId": user.id,
        "name": user.name,
    })
    await hub.join_room(org.id, user.id, user.name, call.room_id)
    return {"roomId": call.room_id}


@router.post("/realtime/calls/decline")
async def decline_call(body: CallActionIn, ctx=Depends(get_org_context)):
    user, org, _ = ctx
    call = hub._calls.get(body.callId)
    if not call or call.to_user_id != user.id:
        raise HTTPException(404, "Call not found.")
    await hub.end_call(body.callId, status="declined")
    return {"ok": True}


@router.post("/realtime/calls/end")
async def end_call(body: CallActionIn, ctx=Depends(get_org_context)):
    _, org, _ = ctx
    await hub.end_call(body.callId, status="ended")
    return {"ok": True}


class DmIn(BaseModel):
    message: str


@router.get("/realtime/dms/{peer_id}/messages")
def dm_history(peer_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, _ = ctx
    rows = (
        db.query(DirectMessage)
        .filter(
            DirectMessage.org_id == org.id,
            ((DirectMessage.from_user_id == user.id) & (DirectMessage.to_user_id == peer_id))
            | ((DirectMessage.from_user_id == peer_id) & (DirectMessage.to_user_id == user.id)),
        )
        .order_by(DirectMessage.created_at.asc())
        .limit(100)
        .all()
    )
    return {
        "messages": [
            {
                "id": m.id,
                "fromUserId": m.from_user_id,
                "toUserId": m.to_user_id,
                "content": m.content,
                "read": m.read,
                "ts": m.created_at.isoformat(),
                "mine": m.from_user_id == user.id,
            }
            for m in rows
        ]
    }


@router.post("/realtime/dms/{peer_id}/messages")
async def send_dm(peer_id: str, body: DmIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, _ = ctx
    text = body.message.strip()
    if not text:
        raise HTTPException(400, "Message required.")
    if peer_id == user.id:
        raise HTTPException(400, "Cannot message yourself.")
    peer = db.get(User, peer_id)
    if not peer:
        raise HTTPException(404, "User not found.")
    msg = DirectMessage(
        id=uid(),
        org_id=org.id,
        from_user_id=user.id,
        to_user_id=peer_id,
        content=text,
    )
    db.add(msg)
    db.commit()
    db.refresh(msg)
    payload = {
        "id": msg.id,
        "fromUserId": user.id,
        "fromName": user.name,
        "toUserId": peer_id,
        "content": text,
        "ts": msg.created_at.isoformat(),
    }
    await hub.push_event(org.id, peer_id, "dm.message", payload)
    n = push_notification(
        db,
        org.id,
        "message",
        f"Message from {user.name}",
        text[:120],
        href=f"/chat/u/{user.id}",
        user_id=peer_id,
    )
    await hub.push_event(org.id, peer_id, "notification.new", {
        "id": n.id,
        "kind": n.kind,
        "title": n.title,
        "subtitle": n.body,
        "href": n.href,
    })
    return {"ok": True, "message": payload}


@router.get("/realtime/presence")
def get_presence(ctx=Depends(get_org_context)):
    _, org, _ = ctx
    return {"participants": hub.presence_payload(org.id)}
