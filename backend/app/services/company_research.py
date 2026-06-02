"""Research company details and train AI employees on org context."""

from datetime import datetime

from sqlalchemy.orm import Session

from app.models import OrgAIEmployee, Organization
from app.services.llm import complete
from app.services.org_config import OrgConfig, resolve_prompt
from app.services.tools import log_activity


def _company_brief(org: Organization) -> str:
    parts = [
        f"Company: {org.name}",
        f"Website: {org.website or 'N/A'}",
        f"Product: {org.product or 'N/A'}",
        f"Description: {org.description or ''}",
        f"What we do: {org.what_we_do or ''}",
    ]
    return "\n".join(p for p in parts if p.strip())


def research_and_train(db: Session, org: Organization, cfg: OrgConfig) -> dict:
    """Use LLM to synthesize company intel and update employee prompts."""
    if not cfg.ai_ready():
        return {"trained": False, "reason": "No AI provider configured"}

    brief = _company_brief(org)
    manager = (
        db.query(OrgAIEmployee)
        .filter(OrgAIEmployee.org_id == org.id, OrgAIEmployee.is_manager == True, OrgAIEmployee.enabled == True)  # noqa: E712
        .first()
    )
    provider = manager.provider if manager else "openai"
    model = cfg.model_for_employee(manager) if manager else cfg.model_for(provider)

    system = (
        "You are a company research analyst. Given company profile fields, produce a concise "
        "intelligence brief (400-700 words) covering: mission, product, target customers, "
        "market positioning, key differentiators, and how an AI team should operate for this company. "
        "Be specific and actionable. English only."
    )
    try:
        intel, _ = complete(cfg, provider, system, brief, temperature=0.4, model=model)
    except RuntimeError as e:
        return {"trained": False, "reason": str(e)}

    org.company_context = intel.strip()
    org.company_trained_at = datetime.utcnow()

    employees = db.query(OrgAIEmployee).filter(OrgAIEmployee.org_id == org.id).all()
    for emp in employees:
        base = resolve_prompt(emp.system_prompt, org)
        marker = f"--- COMPANY TRAINING ({org.name}) ---"
        if marker in base:
            base = base.split(marker)[0].rstrip()
        role_note = (
            f"\n\n{marker}\n"
            f"{intel.strip()}\n"
            f"As {emp.name} ({emp.role}), tailor every response to this company's goals, "
            f"voice, and market. Reference company context naturally."
        )
        emp.system_prompt = base + role_note

    db.commit()
    log_activity(
        db,
        org.id,
        "system",
        "FoundrOS",
        f"AI team trained on {org.name} company profile ({len(employees)} agents updated).",
        "Settings",
    )
    return {"trained": True, "agentsUpdated": len(employees), "contextLength": len(intel)}
