"""Human team management — invites, roles, removal."""

from __future__ import annotations

import secrets
from datetime import datetime, timedelta

from sqlalchemy.orm import Session

from app.config import settings
from app.models import OrgInvite, OrgMember, Organization, User, uid
from app.services.email_send import send_org_email
from app.services.org_config import can_manage_org
from app.services.platform_tokens import prefer_office_mail_provider

VALID_ROLES = ("owner", "admin", "member")
INVITE_DAYS = 14

ROLE_LABELS = {
    "owner": "Owner",
    "admin": "Admin",
    "member": "Member",
}

ROLE_PERMISSIONS = {
    "owner": ["workspace", "settings", "team", "invite"],
    "admin": ["workspace", "settings", "team", "invite"],
    "member": ["workspace"],
}


def permissions_for_role(role: str) -> list[str]:
    return ROLE_PERMISSIONS.get(role, ["workspace"])


def _invite_token() -> str:
    return secrets.token_urlsafe(24)


def invite_link(token: str) -> str:
    base = settings.frontend_url.rstrip("/")
    return f"{base}/onboarding?invite={token}"


def _active_invite(db: Session, org_id: str, email: str) -> OrgInvite | None:
    now = datetime.utcnow()
    return (
        db.query(OrgInvite)
        .filter(
            OrgInvite.org_id == org_id,
            OrgInvite.email == email.lower(),
            OrgInvite.accepted_at.is_(None),
            OrgInvite.expires_at > now,
        )
        .first()
    )


def list_team(db: Session, org: Organization, user: User, membership: OrgMember) -> dict:
    members_out = []
    for m in db.query(OrgMember).filter(OrgMember.org_id == org.id).order_by(OrgMember.joined_at).all():
        u = db.get(User, m.user_id)
        if not u:
            continue
        members_out.append(
            {
                "id": u.id,
                "name": u.name,
                "email": u.email,
                "role": m.role,
                "joinedAt": m.joined_at.isoformat() if m.joined_at else None,
                "isYou": u.id == user.id,
                "permissions": permissions_for_role(m.role),
            }
        )

    now = datetime.utcnow()
    invites_out = []
    for inv in (
        db.query(OrgInvite)
        .filter(OrgInvite.org_id == org.id, OrgInvite.accepted_at.is_(None), OrgInvite.expires_at > now)
        .order_by(OrgInvite.created_at.desc())
        .all()
    ):
        invites_out.append(
            {
                "id": inv.id,
                "email": inv.email,
                "role": inv.role,
                "invitedBy": inv.invited_by,
                "createdAt": inv.created_at.isoformat(),
                "expiresAt": inv.expires_at.isoformat(),
                "inviteLink": invite_link(inv.token),
            }
        )

    return {
        "orgCode": org.org_code,
        "orgName": org.name,
        "canManage": can_manage_org(membership.role),
        "yourRole": membership.role,
        "yourPermissions": permissions_for_role(membership.role),
        "members": members_out,
        "invites": invites_out,
        "roles": [{"id": r, "label": ROLE_LABELS[r], "permissions": ROLE_PERMISSIONS[r]} for r in VALID_ROLES if r != "owner"],
    }


def create_invite(
    db: Session,
    org: Organization,
    inviter: User,
    membership: OrgMember,
    email: str,
    role: str = "member",
) -> dict:
    if not can_manage_org(membership.role):
        raise PermissionError("Only owners and admins can invite teammates.")
    if role not in ("admin", "member"):
        raise ValueError("Invites can only assign Admin or Member roles.")
    if membership.role != "owner" and role == "admin":
        raise PermissionError("Only owners can invite admins.")

    email_norm = email.strip().lower()
    if not email_norm or "@" not in email_norm:
        raise ValueError("Valid email is required.")

    existing_user = db.query(User).filter(User.email == email_norm).first()
    if existing_user:
        member = (
            db.query(OrgMember)
            .filter(OrgMember.org_id == org.id, OrgMember.user_id == existing_user.id)
            .first()
        )
        if member:
            raise ValueError(f"{email_norm} is already on the team.")

    pending = _active_invite(db, org.id, email_norm)
    if pending:
        token = pending.token
        inv = pending
        inv.role = role
        inv.invited_by = inviter.name
    else:
        token = _invite_token()
        inv = OrgInvite(
            id=uid(),
            org_id=org.id,
            email=email_norm,
            role=role,
            token=token,
            invited_by=inviter.name,
            expires_at=datetime.utcnow() + timedelta(days=INVITE_DAYS),
        )
        db.add(inv)
    db.commit()
    db.refresh(inv)

    link = invite_link(token)
    email_sent = False
    mail_provider = prefer_office_mail_provider(db, org.id)
    if mail_provider:
        try:
            send_org_email(
                db,
                org.id,
                email_norm,
                f"Join {org.name} on FoundrOS",
                (
                    f"Hi,\n\n{inviter.name} invited you to join {org.name} on FoundrOS as {ROLE_LABELS.get(role, role)}.\n\n"
                    f"Accept your invite:\n{link}\n\n"
                    f"Or use org code {org.org_code} after signing up.\n\n"
                    f"This link expires in {INVITE_DAYS} days."
                ),
                prefer=mail_provider,
            )
            email_sent = True
        except Exception:
            email_sent = False

    return {
        "id": inv.id,
        "email": inv.email,
        "role": inv.role,
        "inviteLink": link,
        "emailSent": email_sent,
        "expiresAt": inv.expires_at.isoformat(),
    }


def revoke_invite(db: Session, org_id: str, invite_id: str, membership: OrgMember) -> None:
    if not can_manage_org(membership.role):
        raise PermissionError("Only owners and admins can revoke invites.")
    inv = db.query(OrgInvite).filter(OrgInvite.id == invite_id, OrgInvite.org_id == org_id).first()
    if not inv:
        raise LookupError("Invite not found.")
    db.delete(inv)
    db.commit()


def update_member_role(
    db: Session,
    org_id: str,
    target_user_id: str,
    new_role: str,
    actor: User,
    membership: OrgMember,
) -> None:
    if not can_manage_org(membership.role):
        raise PermissionError("Only owners and admins can change roles.")
    if new_role not in VALID_ROLES:
        raise ValueError("Invalid role.")
    if target_user_id == actor.id:
        raise ValueError("You cannot change your own role.")
    if new_role in ("owner", "admin") and membership.role != "owner":
        raise PermissionError("Only owners can assign owner or admin roles.")

    target = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org_id, OrgMember.user_id == target_user_id)
        .first()
    )
    if not target:
        raise LookupError("Member not found.")
    if target.role == "owner" and membership.role != "owner":
        raise PermissionError("Only owners can change an owner's role.")
    if target.role == "owner" and new_role != "owner":
        owners = (
            db.query(OrgMember)
            .filter(OrgMember.org_id == org_id, OrgMember.role == "owner")
            .count()
        )
        if owners <= 1:
            raise ValueError("Cannot demote the only owner. Promote someone else first.")

    target.role = new_role
    db.commit()


def remove_member(
    db: Session,
    org_id: str,
    target_user_id: str,
    actor: User,
    membership: OrgMember,
) -> None:
    if target_user_id == actor.id:
        target = (
            db.query(OrgMember)
            .filter(OrgMember.org_id == org_id, OrgMember.user_id == target_user_id)
            .first()
        )
        if target and target.role == "owner":
            owners = (
                db.query(OrgMember)
                .filter(OrgMember.org_id == org_id, OrgMember.role == "owner")
                .count()
            )
            if owners <= 1:
                raise ValueError("You are the only owner. Promote another owner before leaving.")
    elif not can_manage_org(membership.role):
        raise PermissionError("Only owners and admins can remove teammates.")

    target = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org_id, OrgMember.user_id == target_user_id)
        .first()
    )
    if not target:
        raise LookupError("Member not found.")
    if target.role == "owner" and target_user_id != actor.id:
        raise PermissionError("Cannot remove an owner. They must leave voluntarily or be demoted first.")
    if target.role == "owner" and target_user_id == actor.id:
        owners = (
            db.query(OrgMember)
            .filter(OrgMember.org_id == org_id, OrgMember.role == "owner")
            .count()
        )
        if owners <= 1:
            raise ValueError("Cannot leave as the only owner.")

    db.delete(target)
    db.commit()


def accept_invite(db: Session, user: User, token: str) -> tuple[Organization, str]:
    now = datetime.utcnow()
    inv = (
        db.query(OrgInvite)
        .filter(OrgInvite.token == token.strip(), OrgInvite.accepted_at.is_(None), OrgInvite.expires_at > now)
        .first()
    )
    if not inv:
        raise LookupError("Invite not found or expired.")
    if user.email.lower() != inv.email.lower():
        raise PermissionError(f"This invite was sent to {inv.email}. Sign in with that email to accept.")

    org = db.get(Organization, inv.org_id)
    if not org:
        raise LookupError("Organization not found.")

    existing = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org.id, OrgMember.user_id == user.id)
        .first()
    )
    if existing:
        inv.accepted_at = now
        db.commit()
        return org, existing.role

    db.add(OrgMember(org_id=org.id, user_id=user.id, role=inv.role))
    inv.accepted_at = now
    db.commit()
    return org, inv.role
