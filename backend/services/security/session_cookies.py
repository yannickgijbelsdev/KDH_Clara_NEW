"""HttpOnly session cookie (12h absolute, 60 min idle) + short-lived in-memory access tokens."""
import os
import uuid
from datetime import datetime, timezone, timedelta

import jwt
from fastapi import HTTPException, Request, Response

from database import db, JWT_SECRET, JWT_ALGORITHM
from services.audit import get_client_ip

COOKIE_NAME = "clara_session"
COOKIE_PATH = "/api/auth"
SESSION_HOURS = 12
IDLE_MINUTES = 60
ACCESS_MINUTES = 15


def _allowed_origins() -> set:
    return {o.strip().rstrip("/") for o in os.environ.get("CORS_ORIGINS", "").split(",") if o.strip()}


def assert_csrf_safe(request: Request) -> None:
    """Cookie-authenticated endpoints: require the custom header + a trusted Origin (when sent)."""
    if request.headers.get("x-requested-with") != "XMLHttpRequest":
        raise HTTPException(status_code=403, detail="CSRF check failed")
    origin = (request.headers.get("origin") or "").rstrip("/")
    if origin and origin not in _allowed_origins():
        raise HTTPException(status_code=403, detail="CSRF check failed (origin)")


async def create_session(request: Request, user: dict, team_id: str, auth_method: str = "password") -> dict:
    now = datetime.now(timezone.utc)
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": user["id"],
        "user_name": user.get("name", ""),
        "user_email": user.get("email", ""),
        "ip": get_client_ip(request),
        "user_agent": request.headers.get("user-agent", "Unknown")[:300],
        "started_at": now.isoformat(),
        "last_active": now.isoformat(),
        "expires_at": (now + timedelta(hours=SESSION_HOURS)).isoformat(),
        "active": True,
        "team_id": team_id,
        "auth_method": auth_method,
    }
    await db.sessions.insert_one({**doc})
    # Signing in always puts you back on "online".
    from services import inbox
    await inbox.set_status(user["id"], "online")
    await db.user_presence.update_one({"user_id": user["id"]}, {"$set": {"idle_since": None}})
    # Koodh Support Staff are put in the support queue straight away.
    try:
        from services.support_queue import sign_in_on_login
        await sign_in_on_login(user["id"])
    except Exception:  # never block a sign-in on this
        pass
    return doc


def set_session_cookie(response: Response, session: dict) -> None:
    expires = datetime.fromisoformat(session["expires_at"])
    token = jwt.encode(
        {"type": "refresh", "session_id": session["id"], "user_id": session["user_id"], "exp": expires.timestamp()},
        JWT_SECRET, algorithm=JWT_ALGORITHM,
    )
    max_age = max(0, int((expires - datetime.now(timezone.utc)).total_seconds()))
    response.set_cookie(COOKIE_NAME, token, max_age=max_age, httponly=True, secure=True,
                        samesite="strict", path=COOKIE_PATH)


def clear_session_cookie(response: Response) -> None:
    response.delete_cookie(COOKIE_NAME, path=COOKIE_PATH, secure=True, httponly=True, samesite="strict")


def read_session_cookie(request: Request) -> dict | None:
    raw = request.cookies.get(COOKIE_NAME)
    if not raw:
        return None
    try:
        payload = jwt.decode(raw, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.PyJWTError:
        return None
    return payload if payload.get("type") == "refresh" else None


async def end_session(session_id: str, reason: str) -> None:
    await db.sessions.update_one(
        {"id": session_id, "active": True},
        {"$set": {"active": False, "ended_at": datetime.now(timezone.utc).isoformat(), "end_reason": reason}},
    )
