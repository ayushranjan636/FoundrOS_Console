import json

from sqlalchemy.orm import Session

from app.models import UsageEvent


def log_usage(
    db: Session,
    org_id: str,
    service: str,
    provider: str,
    units: float,
    unit_type: str,
    model: str | None = None,
    cost_inr: float = 0,
    cost_usd: float = 0,
    meta: dict | None = None,
):
    db.add(
        UsageEvent(
            org_id=org_id,
            service=service,
            provider=provider,
            model=model,
            units=units,
            unit_type=unit_type,
            cost_inr=cost_inr,
            cost_usd=cost_usd,
            meta_json=json.dumps(meta or {}),
        )
    )
    db.commit()


# Rough local cost estimates (INR per 1K tokens) for dashboard display
COST_PER_1K = {"openai": 0.15, "anthropic": 0.25, "gemini": 0.08}


def estimate_llm_cost(provider: str, prompt_len: int, reply_len: int) -> float:
    tokens = (prompt_len + reply_len) / 4
    rate = COST_PER_1K.get(provider, 0.1)
    return round((tokens / 1000) * rate, 4)
