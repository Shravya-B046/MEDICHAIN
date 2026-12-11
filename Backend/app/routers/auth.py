import base64
from datetime import datetime, timedelta, timezone
import hashlib
import hmac
import json
import os
import re
import secrets
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.orm import Session

try:
    from pwdlib import PasswordHash
    _pwdlib_hasher = PasswordHash.recommended()
except ImportError:
    _pwdlib_hasher = None

from app.config import settings
from app.dependencies import get_db
from app.models.user import User

router = APIRouter(prefix="/api/auth", tags=["Authentication"])
_TOKEN_SIGNING_KEY = hashlib.sha256(
    (os.getenv("MEDICHAIN_AUTH_SECRET") or settings.DATABASE_URL or "medichain-local-auth-key").encode("utf-8")
).digest()


def create_signed_session_token(user_id: int, ttl_hours: int = 24 * 30) -> str:
    """Creates a stateless HMAC-SHA256 session token that survives server restarts."""
    exp_ts = int((datetime.now(timezone.utc) + timedelta(hours=ttl_hours)).timestamp())
    payload_b64 = base64.urlsafe_b64encode(
        json.dumps({"uid": user_id, "exp": exp_ts}, separators=(",", ":")).encode("utf-8")
    ).decode("ascii").rstrip("=")
    sig_b64 = base64.urlsafe_b64encode(
        hmac.new(_TOKEN_SIGNING_KEY, payload_b64.encode("ascii"), hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    return f"{payload_b64}.{sig_b64}"


def verify_signed_session_token(token: str) -> int | None:
    """Verifies a signed token and returns user_id if valid and unexpired."""
    if not token or "." not in token:
        return None
    try:
        payload_b64, sig_b64 = token.split(".", 1)
        expected_sig = base64.urlsafe_b64encode(
            hmac.new(_TOKEN_SIGNING_KEY, payload_b64.encode("ascii"), hashlib.sha256).digest()
        ).decode("ascii").rstrip("=")
        if not hmac.compare_digest(sig_b64, expected_sig):
            return None
        padded = payload_b64 + "=" * (-len(payload_b64) % 4)
        data = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
        if int(data.get("exp", 0)) < int(datetime.now(timezone.utc).timestamp()):
            return None
        return int(data["uid"])
    except Exception:
        return None


class _FallbackPasswordHasher:
    """Fast, zero-dependency PBKDF2-SHA256 hasher when pwdlib is not installed."""

    def hash(self, password: str) -> str:
        salt = secrets.token_hex(16)
        dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120000).hex()
        return f"pbkdf2_sha256${salt}${dk}"

    def verify(self, password: str, stored_hash: str) -> bool:
        if stored_hash.startswith("pbkdf2_sha256$"):
            _, salt, expected = stored_hash.split("$", 2)
            dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), 120000).hex()
            return secrets.compare_digest(dk, expected)
        if _pwdlib_hasher is not None:
            return _pwdlib_hasher.verify(password, stored_hash)
        return False


class _SafePasswordHasher:
    def hash(self, password: str) -> str:
        if _pwdlib_hasher is not None:
            return _pwdlib_hasher.hash(password)
        return _FallbackPasswordHasher().hash(password)

    def verify(self, password: str, stored_hash: str) -> bool:
        if stored_hash.startswith("pbkdf2_sha256$"):
            return _FallbackPasswordHasher().verify(password, stored_hash)
        if _pwdlib_hasher is not None:
            return _pwdlib_hasher.verify(password, stored_hash)
        return False


password_hasher = _SafePasswordHasher()
bearer_scheme = HTTPBearer(auto_error=False)

# In-memory session store for local/demo clarity; move to Redis/DB/JWT in production
ACTIVE_SESSIONS: dict[str, dict] = {}

MAX_FAILED_ATTEMPTS = 5
LOCKOUT_MINUTES = 15
RESET_TOKEN_MINUTES = 15
SESSION_TTL_HOURS = 12


def ensure_utc(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def normalize_gmail(value: str) -> str:
    cleaned = (value or "").strip().lower()
    local_part = cleaned.split("@", 1)[0] if "@" in cleaned else ""
    if (
        not re.fullmatch(r"[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@gmail\.com", cleaned)
        or ".." in local_part
    ):
        raise ValueError(
            "Invalid email or password. Please enter a valid Gmail account (@gmail.com) and password."
        )
    return cleaned


def normalize_org_email(value: str) -> str:
    cleaned = (value or "").strip().lower()
    local_part = cleaned.split("@", 1)[0] if "@" in cleaned else ""
    if (
        not re.fullmatch(
            r"[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.org",
            cleaned,
        )
        or ".." in local_part
    ):
        raise ValueError(
            "Invalid email or password. Hospital Admin accounts require a valid organizational .org email address."
        )
    return cleaned


def validate_strong_password(password: str) -> str:
    if not password or len(password) < 8:
        raise ValueError(
            "Invalid email or password. Password must be at least 8 characters long and include a letter and a number."
        )
    if not re.search(r"[A-Za-z]", password) or not re.search(r"\d", password):
        raise ValueError(
            "Invalid email or password. Password must include at least one letter and one number."
        )
    return password


def hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


class RegisterRequest(BaseModel):
    email: str
    password: str = Field(min_length=8, max_length=128)
    full_name: str = Field(min_length=2, max_length=120)
    role: str = Field(default="Patient")

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_strong_password(v)

    @field_validator("role")
    @classmethod
    def check_role(cls, v: str) -> str:
        allowed = {"Patient", "Doctor", "Hospital Admin"}
        return v if v in allowed else "Patient"

    @model_validator(mode="after")
    def check_role_email(self):
        if self.role == "Hospital Admin":
            self.email = normalize_org_email(self.email)
        else:
            self.email = normalize_gmail(self.email)
        return self


class LoginRequest(BaseModel):
    email: str
    password: str = Field(min_length=8, max_length=128)
    role: str = Field(default="Patient")

    @field_validator("password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_strong_password(v)

    @field_validator("role")
    @classmethod
    def check_role(cls, v: str) -> str:
        allowed = {"Patient", "Doctor", "Hospital Admin"}
        return v if v in allowed else "Patient"

    @model_validator(mode="after")
    def check_role_email(self):
        if self.role == "Hospital Admin":
            self.email = normalize_org_email(self.email)
        else:
            self.email = normalize_gmail(self.email)
        return self


class ForgotPasswordRequest(BaseModel):
    email: str

    @field_validator("email")
    @classmethod
    def check_gmail(cls, v: str) -> str:
        return normalize_gmail(v)


class ResetPasswordRequest(BaseModel):
    email: str
    token: str = Field(min_length=6, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)

    @field_validator("email")
    @classmethod
    def check_gmail(cls, v: str) -> str:
        return normalize_gmail(v)

    @field_validator("new_password")
    @classmethod
    def check_password(cls, v: str) -> str:
        return validate_strong_password(v)


def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User:
    if not credentials or credentials.scheme.lower() != "bearer":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")

    token_str = credentials.credentials
    user_id = verify_signed_session_token(token_str)

    if user_id is None:
        session = ACTIVE_SESSIONS.get(token_str)
        if not session:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid or expired session")

        expires_at = ensure_utc(session["expires_at"])
        if expires_at and datetime.now(timezone.utc) > expires_at:
            ACTIVE_SESSIONS.pop(token_str, None)
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Session expired")
        user_id = session["user_id"]

    user = db.execute(select(User).where(User.id == user_id)).scalar_one_or_none()
    if not user or not user.is_active:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Account inactive")

    return user


@router.post("/register", status_code=status.HTTP_201_CREATED)
def register_user(payload: RegisterRequest, request: Request, db: Session = Depends(get_db)):
    existing = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This Gmail address is already registered. Please log in instead.",
        )

    user = User(
        email=payload.email,
        full_name=payload.full_name.strip(),
        role=payload.role,
        password_hash=password_hasher.hash(payload.password),
    )
    db.add(user)
    db.commit()

    token = create_signed_session_token(user.id)
    ACTIVE_SESSIONS[token] = {
        "user_id": user.id,
        "expires_at": datetime.now(timezone.utc) + timedelta(hours=24 * 30),
        "ip": request.client.host if request.client else "unknown",
    }

    return {
        "message": "Account registered and signed in successfully!",
        "access_token": token,
        "token_type": "bearer",
        "user": {"id": user.id, "email": user.email, "full_name": user.full_name, "role": user.role},
    }


@router.post("/login")
def login_user(payload: LoginRequest, request: Request, db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    user = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()

    if not user or user.role != payload.role:
        print(f"[AUTH DEBUG] Login failed: '{payload.email}' is NOT registered for role '{payload.role}'.")
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Email or Password",
        )

    locked_until = ensure_utc(user.locked_until)
    if locked_until and now < locked_until:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many failed login attempts. Please try again later.",
        )

    if not password_hasher.verify(payload.password, user.password_hash):
        print(f"[AUTH DEBUG] Login failed: Password mismatch for '{payload.email}'.")
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= MAX_FAILED_ATTEMPTS:
            user.locked_until = now + timedelta(minutes=LOCKOUT_MINUTES)
            user.failed_login_attempts = 0
        db.commit()

        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Email or Password",
        )

    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()

    token = create_signed_session_token(user.id)
    ACTIVE_SESSIONS[token] = {
        "user_id": user.id,
        "expires_at": now + timedelta(hours=24 * 30),
        "ip": request.client.host if request.client else "unknown",
    }

    return {
        "access_token": token,
        "token_type": "bearer",
        "user": {
            "id": user.id,
            "email": user.email,
            "full_name": user.full_name,
            "role": user.role,
        },
    }


@router.post("/forgot-password")
def forgot_password(payload: ForgotPasswordRequest, db: Session = Depends(get_db)):
    user = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()

    response_msg = "If this Gmail is registered, a verification code has been sent."
    if not user:
        return {"message": response_msg}

    raw_code = f"{secrets.randbelow(1000000):06d}"
    user.reset_token_hash = hash_token(raw_code)
    user.reset_token_expires_at = datetime.now(timezone.utc) + timedelta(minutes=RESET_TOKEN_MINUTES)
    db.commit()

    # TODO: Wire SMTP / email sender here in production; check backend console in dev mode.
    print(f"[DEV ONLY] Password reset verification code for {user.email}: {raw_code}")

    return {"message": response_msg}


@router.post("/reset-password")
def reset_password(payload: ResetPasswordRequest, db: Session = Depends(get_db)):
    now = datetime.now(timezone.utc)
    user = db.execute(select(User).where(User.email == payload.email)).scalar_one_or_none()
    expires_at = ensure_utc(user.reset_token_expires_at) if user else None

    if (
        not user
        or not user.reset_token_hash
        or not expires_at
        or now > expires_at
        or hash_token(payload.token.strip()) != user.reset_token_hash
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification code",
        )

    user.password_hash = password_hasher.hash(payload.new_password)
    user.reset_token_hash = None
    user.reset_token_expires_at = None
    user.failed_login_attempts = 0
    user.locked_until = None
    db.commit()

    return {"message": "Password updated successfully. You can now log in with your new password."}


@router.get("/me")
def get_me(current_user: User = Depends(get_current_user)):
    return {
        "id": current_user.id,
        "email": current_user.email,
        "full_name": current_user.full_name,
        "role": current_user.role,
    }


@router.post("/logout")
def logout_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    current_user: User = Depends(get_current_user),
):
    if credentials:
        ACTIVE_SESSIONS.pop(credentials.credentials, None)
    return {"message": "Logged out successfully", "user_id": current_user.id}