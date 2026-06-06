"""Wake-word detection and false-positive gating for external meetings."""

from __future__ import annotations

import re

from app.services.agents import parse_json_object
from app.services.llm import complete
from app.services.org_config import OrgConfig, get_employee

# Direct address at sentence start or after pause punctuation
_MAYA_WAKE = re.compile(
    r"(?:^|[.!?,\u2014\u2013]\s*|\b(?:hey|hi|ok|okay|so|listen)\s+)"
    r"(?:maya|maaya|माया)\b[\s,:\u2014\u2013\-]*",
    re.IGNORECASE,
)
_ALL_WAKE = re.compile(
    r"(?:^|[.!?,\u2014\u2013]\s*|\b(?:hey|ok|okay|so)\s+)"
    r"all\b[\s,:\u2014\u2013\-]*",
    re.IGNORECASE,
)

# Third-person / reference — skip without LLM
_FALSE_POSITIVE = re.compile(
    r"\b(?:ask|tell|email|call|ping|from|with|about|like|said|told|"
    r"spoke|met|know|knows|knowing|hr|accounting|team)\s+(?:maya|maaya)\b",
    re.IGNORECASE,
)


def detect_wake(text: str) -> tuple[str | None, str]:
    """Return (target, question) where target is 'maya' | 'all' | None."""
    clean = (text or "").strip()
    if not clean or len(clean) < 4:
        return None, ""

    if _FALSE_POSITIVE.search(clean):
        return None, ""

    for pattern, target in ((_MAYA_WAKE, "maya"), (_ALL_WAKE, "all")):
        m = pattern.search(clean)
        if m:
            question = clean[m.end() :].strip(" ,.\u2014\u2013-")
            if len(question) < 2:
                question = clean
            return target, question

    return None, ""


def llm_confirm_wake(cfg: OrgConfig, speaker: str, text: str, target: str) -> bool:
    """Cheap gate — only runs when regex already matched."""
    system = (
        "You decide if a meeting participant is DIRECTLY invoking the AI assistant "
        f"named Maya (wake target: {target}). "
        "Return JSON only: {\"invoke\": true|false, \"reason\": \"...\"}. "
        "invoke=true ONLY for direct address like 'Maya, summarize pricing' or 'All, any objections?'. "
        "invoke=false when Maya is mentioned as a person, past reference, or third party "
        "(e.g. 'ask Maya from accounting', 'Maya said yesterday')."
    )
    user = f"Speaker: {speaker}\nUtterance: \"{text}\""
    try:
        manager = get_employee(cfg.db, cfg.org.id, "maya")
        provider = manager.provider if manager else "openai"
        model = cfg.model_for_employee(manager) if manager else None
        raw, _ = complete(cfg, provider, system, user, temperature=0.0, model=model)
        parsed = parse_json_object(raw)
        return bool(parsed.get("invoke"))
    except Exception:
        # Fail closed — don't speak if gate errors
        return False
