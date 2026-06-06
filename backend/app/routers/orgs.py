import json

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.database import get_db
from app.deps import get_current_user, get_org_context
from app.models import (
    EmployeeTemplate,
    OrgAIEmployee,
    OrgMember,
    OrgProvider,
    Organization,
    User,
    parse_json_list,
)
from app.security import create_token
from app.services.company_research import research_and_train
from app.services.team import (
    accept_invite,
    create_invite,
    list_team,
    remove_member,
    revoke_invite,
    update_member_role,
)
from app.services.org_config import OrgConfig, can_manage_org, generate_org_code, resolve_prompt

router = APIRouter(prefix="/orgs", tags=["orgs"])


class CreateOrgIn(BaseModel):
    name: str


class JoinOrgIn(BaseModel):
    orgCode: str | None = None
    inviteToken: str | None = None


class TeamIn(BaseModel):
    templateIds: list[str]


class ProviderIn(BaseModel):
    type: str
    provider: str
    model: str | None = None
    apiKey: str | None = None
    isDefault: bool = False


class EmployeeMappingIn(BaseModel):
    templateId: str
    provider: str
    llmModel: str | None = None
    voice: str | None = None


class ProvidersIn(BaseModel):
    providers: list[ProviderIn]


class ProfileIn(BaseModel):
    name: str | None = None
    website: str | None = None
    description: str | None = None
    product: str | None = None
    whatWeDo: str | None = None
    tagline: str | None = None
    shortPitch: str | None = None
    oneLiner: str | None = None
    logo: str | None = None
    enableVisuals: bool | None = None


def sync_team(db: Session, org: Organization, template_ids: list[str]):
    templates = {t.template_id: t for t in db.query(EmployeeTemplate).all()}
    if not any(templates.get(tid) and templates[tid].is_manager for tid in template_ids):
        raise HTTPException(400, "Team must include a manager (Maya).")
    existing = {e.template_id: e for e in db.query(OrgAIEmployee).filter(OrgAIEmployee.org_id == org.id).all()}
    id_set = set(template_ids)
    for tid, emp in existing.items():
        emp.enabled = tid in id_set
    for tid in template_ids:
        if tid in existing:
            continue
        t = templates.get(tid)
        if not t:
            continue
        db.add(
            OrgAIEmployee(
                org_id=org.id,
                template_id=t.template_id,
                name=t.name,
                role=t.role,
                department=t.department,
                role_detail=t.role_description,
                gender=t.gender,
                provider=t.default_provider,
                voice=t.default_voice,
                avatar=t.avatar,
                color=t.color,
                is_manager=t.is_manager,
                enabled=True,
                tools_json=t.tools_json,
                system_prompt=t.system_prompt,
            )
        )


@router.post("/create")
def create_org(body: CreateOrgIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not body.name.strip():
        raise HTTPException(400, "Organization name is required.")
    code = generate_org_code(body.name.strip(), db)
    org = Organization(org_code=code, name=body.name.strip(), onboarding_step=1)
    db.add(org)
    db.flush()
    db.add(OrgMember(org_id=org.id, user_id=user.id, role="owner"))
    db.commit()
    token = create_token(user.id, org.id, "owner")
    return {"orgId": org.id, "orgCode": org.org_code, "name": org.name, "token": token}


@router.post("/join")
def join_org(body: JoinOrgIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if body.inviteToken:
        try:
            org, role = accept_invite(db, user, body.inviteToken)
        except PermissionError as e:
            raise HTTPException(403, str(e)) from e
        except LookupError as e:
            raise HTTPException(404, str(e)) from e
        token = create_token(user.id, org.id, role)
        return {
            "orgId": org.id,
            "orgCode": org.org_code,
            "onboardingDone": org.onboarding_done,
            "token": token,
        }

    if not body.orgCode or not body.orgCode.strip():
        raise HTTPException(400, "Org ID or invite link is required.")
    org = db.query(Organization).filter(Organization.org_code == body.orgCode.strip().upper()).first()
    if not org:
        raise HTTPException(404, "Organization not found.")
    existing = db.query(OrgMember).filter(OrgMember.org_id == org.id, OrgMember.user_id == user.id).first()
    if not existing:
        db.add(OrgMember(org_id=org.id, user_id=user.id, role="member"))
        db.commit()
    token = create_token(user.id, org.id, existing.role if existing else "member")
    return {"orgId": org.id, "orgCode": org.org_code, "onboardingDone": org.onboarding_done, "token": token}


@router.get("/me")
def org_me(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    ai = db.query(OrgAIEmployee).filter(OrgAIEmployee.org_id == org.id, OrgAIEmployee.enabled == True).all()  # noqa: E712
    providers = db.query(OrgProvider).filter(OrgProvider.org_id == org.id).all()
    return {
        "org": {
            "id": org.id,
            "orgCode": org.org_code,
            "name": org.name,
            "logo": org.logo if len(org.logo or "") <= 80_000 else None,
            "hasLogo": bool(org.logo),
            "website": org.website,
            "description": org.description,
            "product": org.product,
            "whatWeDo": org.what_we_do,
            "onboardingDone": org.onboarding_done,
            "onboardingStep": org.onboarding_step,
            "enableVisuals": org.enable_visuals,
        },
        "role": membership.role,
        "userId": user.id,
        "aiEmployees": [
            {
                "id": e.template_id,
                "templateId": e.template_id,
                "name": e.name,
                "role": e.role,
                "department": e.department,
                "avatar": e.avatar,
                "color": e.color,
                "gender": e.gender,
                "provider": e.provider,
                "isManager": e.is_manager,
            }
            for e in ai
        ],
        "providers": [
            {
                "id": p.id,
                "type": p.type,
                "provider": p.provider,
                "model": p.model,
                "isDefault": p.is_default,
                "keySet": bool(p.api_key),
            }
            for p in providers
        ],
    }


@router.get("/members")
def org_members(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    data = list_team(db, org, user, membership)
    return {"members": data["members"]}


@router.get("/team")
def get_team(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    return list_team(db, org, user, membership)


class InviteIn(BaseModel):
    email: str
    role: str = "member"


@router.post("/team/invite")
def invite_teammate(body: InviteIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    try:
        return create_invite(db, org, user, membership, body.email, body.role)
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e


class MemberRoleIn(BaseModel):
    role: str


@router.patch("/team/members/{user_id}")
def patch_member_role(user_id: str, body: MemberRoleIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    try:
        update_member_role(db, org.id, user_id, body.role, user, membership)
        return {"ok": True}
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except LookupError as e:
        raise HTTPException(404, str(e)) from e


@router.delete("/team/members/{user_id}")
def delete_member(user_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    user, org, membership = ctx
    try:
        remove_member(db, org.id, user_id, user, membership)
        return {"ok": True}
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except ValueError as e:
        raise HTTPException(400, str(e)) from e
    except LookupError as e:
        raise HTTPException(404, str(e)) from e


@router.delete("/team/invites/{invite_id}")
def delete_invite(invite_id: str, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    try:
        revoke_invite(db, org.id, invite_id, membership)
        return {"ok": True}
    except PermissionError as e:
        raise HTTPException(403, str(e)) from e
    except LookupError as e:
        raise HTTPException(404, str(e)) from e


@router.get("/catalog")
def catalog(db: Session = Depends(get_db)):
    templates = db.query(EmployeeTemplate).all()
    return {
        "catalog": [
            {
                "templateId": t.template_id,
                "name": t.name,
                "role": t.role,
                "department": t.department,
                "gender": t.gender,
                "defaultProvider": t.default_provider,
                "avatar": t.avatar,
                "color": t.color,
                "isManager": t.is_manager,
                "roleDescription": t.role_description,
                "bestFor": parse_json_list(t.best_for_json),
            }
            for t in templates
        ]
    }


@router.post("/onboarding/team")
def save_team(body: TeamIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Only owners/admins can configure the team.")
    if not body.templateIds:
        raise HTTPException(400, "Select at least one AI teammate.")
    templates = {t.template_id: t for t in db.query(EmployeeTemplate).all()}
    if not any(templates.get(tid) and templates[tid].is_manager for tid in body.templateIds):
        raise HTTPException(400, "Select at least one manager (Maya).")
    db.query(OrgAIEmployee).filter(OrgAIEmployee.org_id == org.id).delete()
    for tid in body.templateIds:
        t = templates.get(tid)
        if not t:
            continue
        db.add(
            OrgAIEmployee(
                org_id=org.id,
                template_id=t.template_id,
                name=t.name,
                role=t.role,
                department=t.department,
                role_detail=t.role_description,
                gender=t.gender,
                provider=t.default_provider,
                voice=t.default_voice,
                avatar=t.avatar,
                color=t.color,
                is_manager=t.is_manager,
                tools_json=t.tools_json,
                system_prompt=t.system_prompt,
            )
        )
    org.onboarding_step = 2
    db.commit()
    return {"ok": True, "count": len(body.templateIds)}


@router.post("/onboarding/providers")
def save_providers(body: ProvidersIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Only owners/admins can save providers.")
    db.query(OrgProvider).filter(OrgProvider.org_id == org.id).delete()
    for p in body.providers:
        if not p.apiKey and not p.isDefault:
            continue
        db.add(
            OrgProvider(
                org_id=org.id,
                type=p.type,
                provider=p.provider,
                model=p.model,
                api_key=p.apiKey or None,
                is_default=p.isDefault,
            )
        )
    org.onboarding_step = 3
    db.commit()
    return {"ok": True}


@router.post("/onboarding/profile")
def save_profile(body: ProfileIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Only owners/admins can update profile.")
    if body.name:
        org.name = body.name
    if body.website is not None:
        org.website = body.website
    if body.description is not None:
        org.description = body.description
    if body.product is not None:
        org.product = body.product
    if body.whatWeDo is not None:
        org.what_we_do = body.whatWeDo
    if body.tagline is not None:
        org.tagline = body.tagline
    if body.shortPitch is not None:
        org.short_pitch = body.shortPitch
    if body.oneLiner is not None:
        org.one_liner = body.oneLiner
    if body.logo is not None:
        org.logo = body.logo
    if body.enableVisuals is not None:
        org.enable_visuals = body.enableVisuals
    org.onboarding_done = True
    org.onboarding_step = 4
    db.commit()
    db.refresh(org)
    cfg = OrgConfig(db, org)
    training = research_and_train(db, org, cfg)
    return {"ok": True, "training": training}


@router.post("/settings/retrain")
def retrain_agents(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    """Re-research company profile and refresh all AI agent prompts."""
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Only owners/admins can retrain agents.")
    cfg = OrgConfig(db, org)
    training = research_and_train(db, org, cfg)
    return {"ok": True, "training": training}


@router.get("/plugins")
def list_plugins(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    cfg = OrgConfig(db, org)
    providers = db.query(OrgProvider).filter(OrgProvider.org_id == org.id).all()
    key_map = {(p.type, p.provider): bool(p.api_key) for p in providers}
    plugins = []
    for p in cfg.list_plugins():
        plugins.append({**p, "keySet": key_map.get((p["type"], p["provider"]), False)})
    return {"plugins": plugins}


@router.get("/settings")
def get_settings(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    providers = db.query(OrgProvider).filter(OrgProvider.org_id == org.id).all()
    employees = db.query(OrgAIEmployee).filter(OrgAIEmployee.org_id == org.id).all()
    enabled_ids = {e.template_id for e in employees if e.enabled}
    catalog = db.query(EmployeeTemplate).all()
    cfg = OrgConfig(db, org)
    logo = org.logo or ""
    # Never embed multi-MB base64 logos in settings JSON — browser hangs on parse.
    small_logo = logo if len(logo) <= 80_000 else ""
    return {
        "companyName": org.name,
        "companyLogo": small_logo,
        "hasLogo": bool(logo),
        "logoTooLarge": bool(logo) and len(logo) > 80_000,
        "companyDescription": org.description or "",
        "website": org.website or "",
        "product": org.product or "",
        "whatWeDo": org.what_we_do or "",
        "tagline": org.tagline or "",
        "shortPitch": org.short_pitch or "",
        "oneLiner": org.one_liner or "",
        "enableVisuals": org.enable_visuals,
        "budgetInr": org.budget_inr or 0,
        "companyTrainedAt": org.company_trained_at.isoformat() if org.company_trained_at else None,
        "teamCatalog": [
            {
                "templateId": t.template_id,
                "name": t.name,
                "role": t.role,
                "department": t.department,
                "avatar": t.avatar,
                "isManager": t.is_manager,
                "roleDescription": t.role_description,
                "bestFor": parse_json_list(t.best_for_json),
                "enabled": t.template_id in enabled_ids,
            }
            for t in catalog
        ],
        "providers": [
            {
                "type": p.type,
                "provider": p.provider,
                "model": p.model,
                "isDefault": p.is_default,
                "keySet": bool(p.api_key),
            }
            for p in providers
        ],
        "employeeMappings": [
            {
                "templateId": e.template_id,
                "name": e.name,
                "role": e.role,
                "avatar": e.avatar,
                "provider": e.provider,
                "llmModel": e.llm_model or cfg.model_for(e.provider),
                "voice": e.voice,
                "isManager": e.is_manager,
            }
            for e in employees if e.enabled
        ],
        "availablePlugins": cfg.list_plugins(),
    }


@router.get("/logo")
def get_org_logo(ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, _ = ctx
    return {"companyLogo": org.logo or ""}


class SettingsIn(BaseModel):
    companyName: str | None = None
    companyDescription: str | None = None
    website: str | None = None
    product: str | None = None
    whatWeDo: str | None = None
    tagline: str | None = None
    shortPitch: str | None = None
    oneLiner: str | None = None
    companyLogo: str | None = None
    enableVisuals: bool | None = None
    budgetInr: float | None = None
    providers: list[ProviderIn] | None = None
    employeeMappings: list[EmployeeMappingIn] | None = None
    teamTemplateIds: list[str] | None = None
    trainAgents: bool | None = True


def _save_providers(db: Session, org_id: str, incoming: list[ProviderIn]):
    existing_rows = db.query(OrgProvider).filter(OrgProvider.org_id == org_id).all()
    existing_keys = {(p.type, p.provider): p.api_key for p in existing_rows}
    sarvam_key = ""
    for p in incoming:
        if p.provider == "sarvam" and (p.apiKey or "").strip():
            sarvam_key = p.apiKey.strip()
    if not sarvam_key:
        sarvam_key = existing_keys.get(("tts", "sarvam")) or existing_keys.get(("stt", "sarvam")) or ""
    db.query(OrgProvider).filter(OrgProvider.org_id == org_id).delete()
    for p in incoming:
        key = (p.apiKey or "").strip() or existing_keys.get((p.type, p.provider))
        if p.provider == "sarvam" and sarvam_key:
            key = sarvam_key
        if not key and not p.isDefault:
            continue
        db.add(
            OrgProvider(
                org_id=org_id,
                type=p.type,
                provider=p.provider,
                model=p.model,
                api_key=key or None,
                is_default=p.isDefault,
            )
        )


@router.post("/settings")
def save_settings(body: SettingsIn, ctx=Depends(get_org_context), db: Session = Depends(get_db)):
    _, org, membership = ctx
    if not can_manage_org(membership.role):
        raise HTTPException(403, "Only owners/admins can change settings.")
    if body.companyName:
        org.name = body.companyName
    if body.companyDescription is not None:
        org.description = body.companyDescription
    if body.website is not None:
        org.website = body.website
    if body.product is not None:
        org.product = body.product
    if body.whatWeDo is not None:
        org.what_we_do = body.whatWeDo
    if body.tagline is not None:
        org.tagline = body.tagline
    if body.shortPitch is not None:
        org.short_pitch = body.shortPitch
    if body.oneLiner is not None:
        org.one_liner = body.oneLiner
    if body.companyLogo is not None:
        org.logo = body.companyLogo or None
    if body.enableVisuals is not None:
        org.enable_visuals = body.enableVisuals
    if body.budgetInr is not None:
        org.budget_inr = max(0, body.budgetInr)
    if body.teamTemplateIds is not None:
        sync_team(db, org, body.teamTemplateIds)
    if body.providers is not None:
        _save_providers(db, org.id, body.providers)
    if body.employeeMappings is not None:
        for m in body.employeeMappings:
            emp = (
                db.query(OrgAIEmployee)
                .filter(OrgAIEmployee.org_id == org.id, OrgAIEmployee.template_id == m.templateId)
                .first()
            )
            if not emp:
                continue
            if m.provider:
                emp.provider = m.provider
            if m.llmModel is not None:
                emp.llm_model = m.llmModel or None
            if m.voice is not None:
                emp.voice = m.voice
    db.commit()
    db.refresh(org)
    training = {}
    if body.trainAgents is not False:
        cfg = OrgConfig(db, org)
        training = research_and_train(db, org, cfg)
    return {"ok": True, "training": training}
