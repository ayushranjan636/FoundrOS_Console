"""DB model for external meeting bot sessions (GMeet/Zoom)."""

from __future__ import annotations

import uuid
from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


def _uid() -> str:
    return uuid.uuid4().hex[:24]


class ExternalMeetingSession(Base):
    __tablename__ = "external_meeting_sessions"

    id: Mapped[str] = mapped_column(String(32), primary_key=True, default=_uid)
    org_id: Mapped[str] = mapped_column(ForeignKey("organizations.id", ondelete="CASCADE"), index=True)
    host_user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    meeting_url: Mapped[str] = mapped_column(String(1024), nullable=True)
    platform: Mapped[str] = mapped_column(String(32), default="simulate")
    status: Mapped[str] = mapped_column(String(32), default="active", index=True)
    host_speaker_label: Mapped[str] = mapped_column(String(128), default="Host")
    bot_token: Mapped[str] = mapped_column(String(64), index=True)
    bot_status: Mapped[str] = mapped_column(String(32), default="pending")
    bot_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    transcript_json: Mapped[str] = mapped_column(Text, default="[]")
    last_spoke_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
