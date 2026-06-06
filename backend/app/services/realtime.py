"""In-memory realtime hub for WebSocket presence, calls, and room state."""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from fastapi import WebSocket

logger = logging.getLogger(__name__)


@dataclass
class ParticipantState:
    user_id: str
    name: str
    status: str = "online"  # online | in_meeting | in_call
    room_id: str | None = None
    cam_on: bool = False
    mic_on: bool = False


@dataclass
class CallState:
    call_id: str
    org_id: str
    from_user_id: str
    from_name: str
    to_user_id: str
    room_id: str
    kind: str  # meeting | direct
    status: str = "ringing"  # ringing | active | ended | declined


class RealtimeHub:
    def __init__(self) -> None:
        self._lock = asyncio.Lock()
        self._sockets: dict[str, dict[str, WebSocket]] = {}  # org_id -> user_id -> ws
        self._presence: dict[str, dict[str, ParticipantState]] = {}  # org_id -> user_id
        self._rooms: dict[str, dict[str, ParticipantState]] = {}  # room_id -> user_id
        self._calls: dict[str, CallState] = {}

    async def connect(self, org_id: str, user_id: str, name: str, ws: WebSocket) -> None:
        async with self._lock:
            self._sockets.setdefault(org_id, {})[user_id] = ws
            self._presence.setdefault(org_id, {})[user_id] = ParticipantState(user_id=user_id, name=name)
        await self.broadcast_org(org_id, "presence.update", self.presence_payload(org_id), exclude=user_id)
        await self.send(ws, "presence.sync", self.presence_payload(org_id))

    async def disconnect(self, org_id: str, user_id: str) -> None:
        async with self._lock:
            org_sockets = self._sockets.get(org_id, {})
            org_sockets.pop(user_id, None)
            pres = self._presence.get(org_id, {})
            state = pres.pop(user_id, None)
            if state and state.room_id:
                room = self._rooms.get(state.room_id, {})
                room.pop(user_id, None)
                if not room:
                    self._rooms.pop(state.room_id, None)
                else:
                    await self.broadcast_room(state.room_id, "room.state", self.room_payload(state.room_id))
        await self.broadcast_org(org_id, "presence.update", self.presence_payload(org_id))

    def presence_payload(self, org_id: str) -> list[dict]:
        return [
            {
                "userId": p.user_id,
                "name": p.name,
                "status": p.status,
                "roomId": p.room_id,
                "camOn": p.cam_on,
                "micOn": p.mic_on,
            }
            for p in self._presence.get(org_id, {}).values()
        ]

    def room_payload(self, room_id: str) -> dict:
        participants = self._rooms.get(room_id, {})
        return {
            "roomId": room_id,
            "participants": [
                {
                    "userId": p.user_id,
                    "name": p.name,
                    "camOn": p.cam_on,
                    "micOn": p.mic_on,
                }
                for p in participants.values()
            ],
        }

    async def join_room(
        self,
        org_id: str,
        user_id: str,
        name: str,
        room_id: str,
        *,
        cam_on: bool = False,
        mic_on: bool = False,
    ) -> dict:
        async with self._lock:
            pres = self._presence.setdefault(org_id, {})
            state = pres.get(user_id) or ParticipantState(user_id=user_id, name=name)
            state.name = name
            state.status = "in_meeting"
            state.room_id = room_id
            state.cam_on = cam_on
            state.mic_on = mic_on
            pres[user_id] = state
            room = self._rooms.setdefault(room_id, {})
            room[user_id] = ParticipantState(
                user_id=user_id, name=name, status="in_meeting", room_id=room_id, cam_on=cam_on, mic_on=mic_on
            )
        payload = self.room_payload(room_id)
        await self.broadcast_room(room_id, "room.state", payload)
        await self.broadcast_org(org_id, "presence.update", self.presence_payload(org_id))
        return payload

    async def leave_room(self, org_id: str, user_id: str, room_id: str) -> None:
        async with self._lock:
            pres = self._presence.get(org_id, {})
            if user_id in pres:
                pres[user_id].status = "online"
                pres[user_id].room_id = None
                pres[user_id].cam_on = False
                pres[user_id].mic_on = False
            room = self._rooms.get(room_id, {})
            room.pop(user_id, None)
            if not room:
                self._rooms.pop(room_id, None)
        if room_id in self._rooms:
            await self.broadcast_room(room_id, "room.state", self.room_payload(room_id))
        await self.broadcast_org(org_id, "presence.update", self.presence_payload(org_id))

    async def update_room_media(self, org_id: str, user_id: str, room_id: str, *, cam_on: bool | None = None, mic_on: bool | None = None) -> None:
        async with self._lock:
            room = self._rooms.get(room_id, {})
            p = room.get(user_id)
            if not p:
                return
            if cam_on is not None:
                p.cam_on = cam_on
            if mic_on is not None:
                p.mic_on = mic_on
            pres = self._presence.get(org_id, {}).get(user_id)
            if pres:
                if cam_on is not None:
                    pres.cam_on = cam_on
                if mic_on is not None:
                    pres.mic_on = mic_on
        await self.broadcast_room(room_id, "room.state", self.room_payload(room_id))

    async def start_call(
        self,
        org_id: str,
        call_id: str,
        from_user_id: str,
        from_name: str,
        to_user_id: str,
        room_id: str,
        kind: str = "meeting",
    ) -> CallState:
        call = CallState(
            call_id=call_id,
            org_id=org_id,
            from_user_id=from_user_id,
            from_name=from_name,
            to_user_id=to_user_id,
            room_id=room_id,
            kind=kind,
        )
        async with self._lock:
            self._calls[call_id] = call
        await self.send_user(org_id, to_user_id, "call.incoming", {
            "callId": call_id,
            "fromUserId": from_user_id,
            "fromName": from_name,
            "roomId": room_id,
            "kind": kind,
        })
        return call

    async def end_call(self, call_id: str, status: str = "ended") -> None:
        async with self._lock:
            call = self._calls.pop(call_id, None)
        if not call:
            return
        call.status = status
        payload = {"callId": call_id, "status": status, "roomId": call.room_id}
        await self.send_user(call.org_id, call.from_user_id, "call.ended", payload)
        await self.send_user(call.org_id, call.to_user_id, "call.ended", payload)

    async def relay_to_user(self, org_id: str, to_user_id: str, event_type: str, payload: dict) -> None:
        await self.send_user(org_id, to_user_id, event_type, payload)

    async def send_user(self, org_id: str, user_id: str, event_type: str, payload: dict) -> None:
        ws = self._sockets.get(org_id, {}).get(user_id)
        if ws:
            await self.send(ws, event_type, payload)

    async def broadcast_org(self, org_id: str, event_type: str, payload: Any, *, exclude: str | None = None) -> None:
        for uid, ws in list(self._sockets.get(org_id, {}).items()):
            if exclude and uid == exclude:
                continue
            await self.send(ws, event_type, payload)

    async def broadcast_room(self, room_id: str, event_type: str, payload: dict) -> None:
        for uid in list(self._rooms.get(room_id, {}).keys()):
            for org_id, org_sockets in self._sockets.items():
                ws = org_sockets.get(uid)
                if ws:
                    await self.send(ws, event_type, payload)

    async def send(self, ws: WebSocket, event_type: str, payload: Any) -> None:
        try:
            await ws.send_json({"type": event_type, "payload": payload, "ts": datetime.utcnow().isoformat()})
        except Exception:
            logger.debug("WS send failed for %s", event_type)

    async def push_event(self, org_id: str, user_id: str | None, event_type: str, payload: dict) -> None:
        if user_id:
            await self.send_user(org_id, user_id, event_type, payload)
        else:
            await self.broadcast_org(org_id, event_type, payload)


hub = RealtimeHub()
