"""Cloud LLM routing — OpenAI, Anthropic, Gemini, Grok."""

from openai import OpenAI

from app.services.org_config import OrgConfig


def complete(
    cfg: OrgConfig,
    provider: str,
    system: str,
    user: str,
    temperature: float = 0.7,
    model: str | None = None,
) -> tuple[str, str]:
    order = [provider, "openai", "anthropic", "gemini", "grok"]
    seen = set()
    last_err = ""
    for p in order:
        if p in seen:
            continue
        seen.add(p)
        try:
            m = model if p == provider and model else cfg.model_for(p)
            text = _call(cfg, p, system, user, temperature, m)
            if text:
                return text, p
        except Exception as e:
            last_err = str(e)[:200] or type(e).__name__
            continue
    hint = f" Last error: {last_err}" if last_err else ""
    raise RuntimeError(
        "No AI provider available. Add API keys in Settings → AI providers."
        + hint
    )


def _call(cfg: OrgConfig, provider: str, system: str, user: str, temperature: float, model: str) -> str:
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

    if provider == "grok":
        key = cfg.grok_key()
        if not key:
            raise ValueError("no key")
        client = OpenAI(api_key=key, base_url="https://api.x.ai/v1")
        res = client.chat.completions.create(
            model=model,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            temperature=temperature,
        )
        return res.choices[0].message.content or ""

    raise ValueError(f"unknown provider {provider}")
