import json
import re
import secrets

from sqlalchemy.orm import Session

from app.config import settings
from app.models import OrgAIEmployee, OrgProvider, Organization, parse_json_list


def _company_slug(name: str) -> str:
    slug = re.sub(r"[^A-Z0-9]", "", (name or "ORG").upper())[:20]
    return slug or "ORG"


def generate_org_code(company_name: str = "FoundrOS", db: Session | None = None) -> str:
    slug = _company_slug(company_name)
    for _ in range(30):
        digits = f"{secrets.randbelow(10000):04d}"
        code = f"FOS-{slug}-{digits}"
        if db is None:
            return code
        if not db.query(Organization).filter(Organization.org_code == code).first():
            return code
    return f"FOS-{slug}-{secrets.token_hex(2).upper()}"


def can_manage_org(role: str) -> bool:
    return role in ("owner", "admin")


def company_name(org: Organization) -> str:
    return org.name or "FoundrOS"


def company_description(org: Organization) -> str:
    base = org.description or org.what_we_do or "AI-powered workspace"
    if org.company_context:
        return f"{base}\n\n{org.company_context[:2000]}"
    parts = [base]
    if org.product:
        parts.append(f"Product: {org.product}")
    if org.website:
        parts.append(f"Website: {org.website}")
    return ". ".join(parts)


def resolve_prompt(template: str, org: Organization) -> str:
    return template.format(
        company_name=company_name(org),
        company_description=company_description(org),
    )


class OrgConfig:
    def __init__(self, db: Session, org: Organization):
        self.db = db
        self.org = org
        self._providers = (
            db.query(OrgProvider).filter(OrgProvider.org_id == org.id).all()
        )

    def _key(self, ptype: str, provider: str) -> str:
        for p in self._providers:
            if p.type == ptype and p.provider == provider and p.api_key:
                return p.api_key.strip()
        if provider == "openai" and settings.openai_api_key:
            return settings.openai_api_key
        if provider == "anthropic" and settings.anthropic_api_key:
            return settings.anthropic_api_key
        if provider == "gemini" and settings.gemini_api_key:
            return settings.gemini_api_key
        if provider == "sarvam" and settings.sarvam_api_key:
            return settings.sarvam_api_key
        if provider == "deepgram" and settings.deepgram_api_key:
            return settings.deepgram_api_key
        if provider == "grok" and settings.xai_api_key:
            return settings.xai_api_key
        return ""

    def openai_key(self) -> str:
        return self._key("llm", "openai")

    def anthropic_key(self) -> str:
        return self._key("llm", "anthropic")

    def gemini_key(self) -> str:
        return self._key("llm", "gemini")

    def grok_key(self) -> str:
        return self._key("llm", "grok")

    def sarvam_key(self) -> str:
        return self._key("tts", "sarvam") or self._key("stt", "sarvam")

    def deepgram_key(self) -> str:
        return self._key("tts", "deepgram") or self._key("stt", "deepgram")

    def tts_provider(self) -> str:
        for p in self._providers:
            if p.type == "tts" and p.api_key:
                return p.provider
        if settings.deepgram_api_key:
            return "deepgram"
        if settings.sarvam_api_key:
            return "sarvam"
        return ""

    def tts_model(self) -> str:
        for p in self._providers:
            if p.type == "tts" and p.provider == "deepgram" and p.model:
                return p.model.strip()
        for p in self._providers:
            if p.type == "tts" and p.provider == "sarvam" and p.model:
                return p.model.strip()
        return "bulbul:v2"

    def model_for(self, provider: str) -> str:
        for p in self._providers:
            if p.type == "llm" and p.provider == provider and p.model:
                return p.model
        defaults = {
            "openai": "gpt-4o",
            "anthropic": "claude-sonnet-4-20250514",
            "gemini": "gemini-1.5-flash",
            "grok": "grok-2-latest",
        }
        return defaults.get(provider, "gpt-4o-mini")

    def model_for_employee(self, emp: OrgAIEmployee) -> str:
        if getattr(emp, "llm_model", None):
            return emp.llm_model
        return self.model_for(emp.provider)

    def list_plugins(self) -> list[dict]:
        plugins = [
            {"type": "llm", "provider": "openai", "label": "OpenAI", "models": ["gpt-4o", "gpt-4o-mini", "gpt-4.1-mini"]},
            {"type": "llm", "provider": "anthropic", "label": "Anthropic", "models": ["claude-sonnet-4-20250514", "claude-3-5-haiku-latest", "claude-3-5-sonnet-latest"]},
            {"type": "llm", "provider": "gemini", "label": "Google Gemini", "models": ["gemini-1.5-flash", "gemini-1.5-pro"]},
            {"type": "llm", "provider": "grok", "label": "Grok (xAI)", "models": ["grok-2-latest", "grok-2-vision-latest"]},
            {"type": "tts", "provider": "sarvam", "label": "Sarvam AI (Voice — Hindi/Hinglish)", "models": ["bulbul:v2", "bulbul:v3"]},
            {"type": "stt", "provider": "sarvam", "label": "Sarvam AI (Speech)", "models": ["saarika:v2.5"]},
            {"type": "tts", "provider": "deepgram", "label": "Deepgram (Voice — English)", "models": ["aura-asteria-en", "aura-orion-en", "aura-luna-en"]},
            {"type": "stt", "provider": "deepgram", "label": "Deepgram (Speech)", "models": ["nova-2"]},
            {"type": "integration", "provider": "google_sheets", "label": "Google Sheets", "models": []},
            {"type": "integration", "provider": "google_docs", "label": "Google Docs", "models": []},
            {"type": "integration", "provider": "gmail", "label": "Gmail", "models": []},
        ]
        from app.services.integration_catalog import INTEGRATION_CATALOG

        for item in INTEGRATION_CATALOG:
            if item["provider"] not in {p["provider"] for p in plugins if p["type"] == "integration"}:
                plugins.append({
                    "type": "integration",
                    "provider": item["provider"],
                    "label": item["label"],
                    "models": [],
                    "category": item["category"],
                })
        return plugins

    def ai_ready(self) -> bool:
        return bool(self.openai_key() or self.anthropic_key() or self.gemini_key() or self.grok_key())

    def voice_ready(self) -> bool:
        return bool(self.sarvam_key() or self.deepgram_key())

    def enable_visuals(self) -> bool:
        return self.org.enable_visuals


def get_employee(db: Session, org_id: str, template_id: str) -> OrgAIEmployee | None:
    return (
        db.query(OrgAIEmployee)
        .filter(
            OrgAIEmployee.org_id == org_id,
            OrgAIEmployee.template_id == template_id,
            OrgAIEmployee.enabled == True,  # noqa: E712
        )
        .first()
    )


def list_employees(db: Session, org_id: str) -> list[OrgAIEmployee]:
    return (
        db.query(OrgAIEmployee)
        .filter(OrgAIEmployee.org_id == org_id, OrgAIEmployee.enabled == True)  # noqa: E712
        .all()
    )


def employee_tools(emp: OrgAIEmployee) -> list[str]:
    return parse_json_list(emp.tools_json)
