from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import OrgMember, Organization, User
from app.security import decode_token

bearer = HTTPBearer(auto_error=False)


def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if not creds:
        raise HTTPException(401, "Login required.")
    payload = decode_token(creds.credentials)
    if not payload or not payload.get("sub"):
        raise HTTPException(401, "Invalid token.")
    user = db.get(User, payload["sub"])
    if not user:
        raise HTTPException(401, "User not found.")
    return user


def get_org_context(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> tuple[User, Organization, OrgMember]:
    user = get_current_user(creds, db)
    payload = decode_token(creds.credentials)  # type: ignore
    org_id = payload.get("org_id")
    if not org_id:
        raise HTTPException(403, "No organization. Complete onboarding.")
    membership = (
        db.query(OrgMember)
        .filter(OrgMember.org_id == org_id, OrgMember.user_id == user.id)
        .first()
    )
    if not membership:
        raise HTTPException(403, "Not a member of this organization.")
    org = db.get(Organization, org_id)
    if not org:
        raise HTTPException(404, "Organization not found.")
    return user, org, membership


def require_onboarding_done(org: Organization):
    if not org.onboarding_done:
        raise HTTPException(403, "Complete onboarding first.")
