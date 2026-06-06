"""FoundrOS plugin registry — plug in/out optional features without touching core routers."""

from __future__ import annotations

import logging
from collections.abc import Callable
from typing import TYPE_CHECKING

from fastapi import FastAPI

from app.plugins.base import PluginDef

if TYPE_CHECKING:
    from app.models import Organization, User
    from app.services.org_config import OrgConfig
    from sqlalchemy.orm import Session

logger = logging.getLogger(__name__)

_REGISTRY: list[PluginDef] = []
_MAYA_CHAT_HOOKS: list[Callable] = []


def register_plugin(plugin: PluginDef) -> None:
    if any(p.id == plugin.id for p in _REGISTRY):
        logger.warning("Plugin %s already registered — skipping duplicate", plugin.id)
        return
    _REGISTRY.append(plugin)
    logger.info("Registered plugin: %s (%s)", plugin.id, plugin.label)


def register_maya_chat_hook(fn: Callable) -> None:
    _MAYA_CHAT_HOOKS.append(fn)


def run_maya_chat_hooks(
    db: "Session",
    org: "Organization",
    user: "User",
    cfg: "OrgConfig",
    text: str,
) -> str | None:
    for fn in _MAYA_CHAT_HOOKS:
        try:
            reply = fn(db, org, user, cfg, text)
            if reply:
                return reply
        except Exception as exc:
            logger.exception("Maya chat hook failed: %s", exc)
    return None


def all_plugins() -> list[PluginDef]:
    return list(_REGISTRY)


def enabled_plugins() -> list[PluginDef]:
    return [p for p in _REGISTRY if p.enabled()]


def plugin_enabled(plugin_id: str) -> bool:
    for p in _REGISTRY:
        if p.id == plugin_id:
            return p.enabled()
    return False


def list_plugin_catalog() -> list[dict]:
    return [
        {
            "id": p.id,
            "label": p.label,
            "description": p.description,
            "category": p.category,
            "enabled": p.enabled(),
            **p.meta,
        }
        for p in _REGISTRY
    ]


def apply_plugins(app: FastAPI) -> None:
    for plugin in enabled_plugins():
        if plugin.on_register:
            plugin.on_register()
        if plugin.router:
            app.include_router(plugin.router, prefix="/api/v1")
            logger.info("Mounted plugin router: %s", plugin.id)


def _load_builtin_plugins() -> None:
    """Import built-in plugins — each module self-registers on import."""
    try:
        from app.plugins import external_meeting  # noqa: F401
    except ImportError as exc:
        logger.warning("Could not load external_meeting plugin: %s", exc)


_load_builtin_plugins()
