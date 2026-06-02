from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import RedirectResponse
from pydantic import BaseModel
from sqlalchemy.orm import Session

from app.config import settings
from app.database import get_db
from app.deps import get_current_user
from app.models import OrgMember, User
from app.security import create_token, hash_password, verify_password
from app.services.google_auth import (
    auth_token_response,
    build_auth_url,
    create_google_auth_state,
    exchange_auth_code,
    fetch_google_profile,
    find_or_create_google_user,
    google_auth_configured,
    parse_google_auth_state,
)

router = APIRouter(prefix="/auth", tags=["auth"])


class SignupIn(BaseModel):
    name: str
    email: str
    password: str


class LoginIn(BaseModel):
    email: str
    password: str


def _login_payload(db: Session, user: User) -> dict:
    membership = db.query(OrgMember).filter(OrgMember.user_id == user.id).order_by(OrgMember.joined_at).first()
    token = create_token(user.id, membership.org_id if membership else None, membership.role if membership else None)
    return {
        "token": token,
        "user": {"id": user.id, "name": user.name, "email": user.email},
        "orgId": membership.org_id if membership else None,
    }


@router.post("/signup")
def signup(body: SignupIn, db: Session = Depends(get_db)):
    email = body.email.lower().strip()
    if db.query(User).filter(User.email == email).first():
        raise HTTPException(409, "An account with this email already exists.")
    if len(body.password) < 6:
        raise HTTPException(400, "Password must be at least 6 characters.")
    user = User(name=body.name.strip(), email=email, password_hash=hash_password(body.password))
    db.add(user)
    db.commit()
    db.refresh(user)
    return _login_payload(db, user)


@router.post("/login")
def login(body: LoginIn, db: Session = Depends(get_db)):
    email = body.email.lower().strip()
    user = db.query(User).filter(User.email == email).first()
    if not user or not verify_password(body.password, user.password_hash):
        if user and user.google_id:
            raise HTTPException(401, "This account uses Google sign-in. Click Continue with Google.")
        raise HTTPException(401, "Invalid email or password.")
    return _login_payload(db, user)


@router.get("/google/authorize")
def google_authorize(mode: str = "login"):
    if not google_auth_configured():
        raise HTTPException(
            400,
            "Google sign-in not configured. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to backend/.env",
        )
    state = create_google_auth_state(mode)
    return {"authUrl": build_auth_url(state)}


@router.get("/google/callback")
def google_callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    db: Session = Depends(get_db),
):
    frontend = f"{settings.frontend_url.rstrip('/')}/auth/google/callback"
    if error:
        return RedirectResponse(f"{frontend}?error={quote(error)}")
    if not code or not state:
        return RedirectResponse(f"{frontend}?error=missing_code")
    parsed = parse_google_auth_state(state)
    if not parsed:
        return RedirectResponse(f"{frontend}?error=invalid_state")
    try:
        tokens = exchange_auth_code(code)
        profile = fetch_google_profile(tokens["access_token"])
        user = find_or_create_google_user(db, profile)
        payload = auth_token_response(db, user)
    except ValueError as e:
        return RedirectResponse(f"{frontend}?error={quote(str(e))}")
    except Exception:
        return RedirectResponse(f"{frontend}?error=token_exchange")
    org_id = payload.get("orgId") or ""
    return RedirectResponse(f"{frontend}?token={quote(payload['token'])}&orgId={quote(org_id)}")


@router.get("/me")
def me(user: User = Depends(get_current_user)):
    return {"id": user.id, "name": user.name, "email": user.email, "googleLinked": bool(user.google_id)}
