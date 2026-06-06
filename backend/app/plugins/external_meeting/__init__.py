"""External meeting bot plugin — self-hosted join, wake-word speak."""

from __future__ import annotations

from app.config import settings
from app.plugins import register_plugin
from app.plugins.base import PluginDef
from app.plugins.external_meeting.chat_command import register_chat_hooks
from app.plugins.external_meeting.router import router


def _enabled() -> bool:
    return settings.external_meeting_enabled


def _on_register() -> None:
    if _enabled():
        register_chat_hooks()


register_plugin(
    PluginDef(
        id="external_meeting",
        label="External Meeting Bot",
        description="Maya joins GMeet/Zoom via self-hosted bot — no Recall.ai. Chat: join my 3pm meet.",
        category="meeting",
        enabled=_enabled,
        router=router,
        on_register=_on_register,
        meta={"tier": 2, "wakeWords": ["maya", "all"], "selfHosted": True},
    )
)
