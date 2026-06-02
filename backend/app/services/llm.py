"""Enhanced LLM routing with Ollama offline/local fallback."""

import httpx
from openai import OpenAI

from app.config import settings
from app.services.org_config import OrgConfig


def complete(
    cfg: OrgConfig,
    provider: str,
    system: str,
    user: str,
    temperature: float = 0.7,
    model: str | None = None,
) -> tuple[str, str]:
    order = [provider, "ollama", "openai", "anthropic", "gemini"]
    seen = set()
    for p in order:
        if p in seen:
            continue
        seen.add(p)
        try:
            m = model if p == provider and model else cfg.model_for(p)
            if p == "ollama":
                m = settings.ollama_model
            text = _call(cfg, p, system, user, temperature, m)
            if text:
                return text, p
        except Exception:
            continue
    raise RuntimeError("No AI provider available. Add API keys in Settings or run Ollama locally.")


def _call(cfg: OrgConfig, provider: str, system: str, user: str, temperature: float, model: str) -> str:
    if provider == "ollama":
        return _ollama(system, user, model, temperature)

    if provider == "openai":
        key = cfg.openai_key()
        if not key:
            raise ValueError("no key")
        client = OpenAI(api_key=key)
        res = client.chat.completions.create(
            model=model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            temperature=temperature,
        )
        return res.choices[0].message.content or ""

    if provider == "anthropic":
        key = cfg.anthropic_key()
        if not key:
            raise ValueError("no key")
        import anthropic

        client = anthropic.Anthropic(api_key=key)
        msg = client.messages.create(
            model=model,
            max_tokens=1600,
            system=system,
            messages=[{"role": "user", "content": user}],
            temperature=temperature,
        )
        parts = [b.text for b in msg.content if hasattr(b, "text")]
        return "".join(parts)

    if provider == "gemini":
        key = cfg.gemini_key()
        if not key:
            raise ValueError("no key")
        import google.generativeai as genai

        genai.configure(api_key=key)
        gmodel = genai.GenerativeModel(model, system_instruction=system)
        res = gmodel.generate_content(user)
        return res.text or ""

    raise ValueError(f"unknown provider {provider}")


def _ollama(system: str, user: str, model: str, temperature: float) -> str:
    url = f"{settings.ollama_base_url.rstrip('/')}/api/chat"
    payload = {
        "model": model,
        "messages": [
            {"role": "system", "content": system},
            {"role": "user", "content": user},
        ],
        "stream": False,
        "options": {"temperature": temperature},
    }
    with httpx.Client(timeout=120.0) as client:
        res = client.post(url, json=payload)
        res.raise_for_status()
        data = res.json()
        return data.get("message", {}).get("content", "") or ""


def ollama_available() -> bool:
    try:
        with httpx.Client(timeout=2.0) as client:
            r = client.get(f"{settings.ollama_base_url.rstrip('/')}/api/tags")
            return r.status_code == 200
    except Exception:
        return False
