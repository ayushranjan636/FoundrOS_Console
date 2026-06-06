"""Research company details and train AI employees on org context."""

from datetime import datetime

from sqlalchemy.orm import Session

from app.models import EmployeeTemplate, OrgAIEmployee, Organization
from app.services.company_profile import company_fields_brief, website_snippet_for_research
from app.services.llm import complete
from app.services.org_config import OrgConfig, resolve_prompt
from app.services.tools import log_activity


def research_and_train(db: Session, org: Organization, cfg: OrgConfig) -> dict:
    """Research website + profile fields, synthesize intel, refresh all agent prompts."""
    if not cfg.ai_ready():
        return {"trained": False, "reason": "No AI provider configured"}

    brief = company_fields_brief(org)
    website_text = website_snippet_for_research(org)
    research_input = brief
    if website_text:
        research_input += f"\n\nWebsite content ({org.website}):\n{website_text[:6000]}"

    manager = (
        db.query(OrgAIEmployee)
        .filter(OrgAIEmployee.org_id == org.id, OrgAIEmployee.is_manager == True, OrgAIEmployee.enabled == True)  # noqa: E712
        .first()
    )
    provider = manager.provider if manager else "openai"
    model = cfg.model_for_employee(manager) if manager else cfg.model_for(provider)

    system = (
        "You are a company research analyst. Using ONLY the company profile fields and website "
        "content provided, produce a concise intelligence brief (400-700 words) covering: mission, "
        "product, target customers, market positioning, key differentiators, messaging angles, "
        "and how an AI team should operate for this company. "
        "Do NOT invent or assume details about other companies. English only."
    )
    try:
        intel, _ = complete(cfg, provider, system, research_input, temperature=0.35, model=model)
    except RuntimeError as e:
        return {"trained": False, "reason": str(e)}

    org.company_context = intel.strip()
    org.company_trained_at = datetime.utcnow()

    templates = {t.template_id: t for t in db.query(EmployeeTemplate).all()}
    employees = db.query(OrgAIEmployee).filter(OrgAIEmployee.org_id == org.id).all()
    marker = f"--- COMPANY TRAINING ({org.name}) ---"

    for emp in employees:
        t = templates.get(emp.template_id)
        if t:
            base = resolve_prompt(t.system_prompt, org)
        else:
            old = emp.system_prompt or ""
            base = old.split(marker)[0].rstrip() if marker in old else old
            base = resolve_prompt(base, org)

        role_note = (
            f"\n\n{marker}\n"
            f"{intel.strip()}\n"
            f"As {emp.name} ({emp.role}), every response must reflect {org.name}"
            f"{f' and {org.product}' if org.product else ''}. "
            f"Use the company profile in Settings — never default to unrelated products from chat history."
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
    return {
        "trained": True,
        "agentsUpdated": len(employees),
        "contextLength": len(intel),
        "websiteFetched": bool(website_text),
    }
