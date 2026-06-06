"""Plugin contract — optional modules register here and mount via apply_plugins()."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field

from fastapi import APIRouter


@dataclass
class PluginDef:
    id: str
    label: str
    description: str = ""
    category: str = "feature"
    enabled: Callable[[], bool] = lambda: True
    router: APIRouter | None = None
    on_register: Callable[[], None] | None = None
    meta: dict = field(default_factory=dict)
