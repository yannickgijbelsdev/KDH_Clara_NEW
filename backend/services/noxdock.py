"""Noxdock — Koodh Support's platform. Clara is one of its platforms.

Turned on with two settings in Clara's environment:
  NOXDOCK_URL     https://noxdock.com
  NOXDOCK_SECRET  the secret from Noxdock → Platforms → Clara (never sent to a browser)

With it, Help → Koodh Support keeps working the same for customers, but the tickets live in
Noxdock (this server talks to Noxdock as the signed-in person), and customers can also chat
with or call Koodh Support. Koodh Support agents get admin rights on one site for as long as
the ticket is open (see routers/noxdock.py: /api/noxdock/sso).
"""
import hashlib
import hmac
import json
import os
import time
from typing import Optional

import httpx
import jwt
from fastapi import HTTPException

PLATFORM = "clara"
TOKEN_MINUTES = 20
_grant_cache: dict = {}   # grant id → (checked at, active)
GRANT_CHECK_SECONDS = 60


def config() -> tuple:
    return os.environ.get("NOXDOCK_URL", "").rstrip("/"), os.environ.get("NOXDOCK_SECRET", "")


def enabled() -> bool:
    url, secret = config()
    return bool(secret) and url.startswith(("https://", "http://localhost", "http://127.0.0.1"))


def customer_token(user: dict, site: Optional[dict] = None, page_url: str = "") -> str:
    """A short-lived token that lets this person reach Koodh Support in Noxdock — only their own tickets."""
    _, secret = config()
    now = int(time.time())
    claims = {"iss": PLATFORM, "aud": "noxdock-widget", "sub": user["id"], "name": user.get("name", ""), "email": user.get("email", ""),
              "tenant": {"id": (site or {}).get("id", ""), "name": (site or {}).get("name", "")}, "iat": now, "exp": now + TOKEN_MINUTES * 60}
    if page_url:
        claims["page_url"] = page_url[:300]
    return jwt.encode(claims, secret, "HS256")


def verify_from_noxdock(auth: str, method: str, path: str, body: bytes) -> bool:
    """A call from Noxdock to Clara (status and dev-mode sync), signed with the same secret."""
    import re
    _, secret = config()
    m = re.fullmatch(r"Noxdock noxdock:(\d{10}):([0-9a-f]{64})", (auth or "").strip())
    if not secret or not m or abs(time.time() - int(m.group(1))) > 300:
        return False
    msg = f"{m.group(1)}\n{method.upper()}\n{path}\n{hashlib.sha256(body).hexdigest()}".encode()
    return hmac.compare_digest(m.group(2), hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest())


def report_status_later(email: str, status: str, focus_until: Optional[str] = None):
    """A linked Koodh Support account changed its status in Clara: Noxdock passes it on to the other platforms."""
    import asyncio
    import logging

    async def run():
        try:
            await signed("POST", "/api/integrations/presence", {"email": email, "status": status, "focus_until": focus_until}, timeout=8)
        except Exception as e:  # noqa: BLE001 — Clara keeps working without Noxdock
            logging.getLogger("noxdock").warning(f"status to Noxdock failed: {e}")
    asyncio.get_event_loop().create_task(run())


def _sign(method: str, path: str, body: bytes) -> str:
    _, secret = config()
    ts = int(time.time())
    msg = f"{ts}\n{method.upper()}\n{path}\n{hashlib.sha256(body).hexdigest()}".encode()
    return f"Noxdock {PLATFORM}:{ts}:{hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()}"


async def signed(method: str, path: str, payload=None, timeout: float = 20) -> dict:
    """A call from Clara's server to Noxdock's /api/integrations/*."""
    url, _ = config()
    body = json.dumps(payload).encode() if payload is not None else b""
    headers = {"Authorization": _sign(method, path, body), "Content-Type": "application/json"}
    async with httpx.AsyncClient(timeout=timeout) as c:
        r = await c.request(method, url + path, content=body, headers=headers)
    if r.status_code >= 400:
        raise HTTPException(status_code=502 if r.status_code >= 500 else r.status_code, detail=_detail(r))
    return r.json()


async def as_customer(user: dict, site: Optional[dict], method: str, path: str, *, json_body=None, files=None,
                      raw=False, page_url: str = "", timeout: float = 30):
    """Noxdock's widget API, as this signed-in person."""
    url, _ = config()
    headers = {"Authorization": f"Bearer {customer_token(user, site, page_url)}"}
    async with httpx.AsyncClient(timeout=timeout) as c:
        r = await c.request(method, f"{url}/api/widget{path}", json=json_body, files=files, headers=headers)
    if r.status_code >= 400:
        raise HTTPException(status_code=502 if r.status_code >= 500 else r.status_code, detail=_detail(r))
    return r if raw else r.json()


def _detail(r) -> str:
    try:
        d = r.json().get("detail")
        return d if isinstance(d, str) else "Koodh Support could not be reached"
    except ValueError:
        return "Koodh Support could not be reached"


def read_sso(token: str) -> dict:
    """The signed hand-over from Noxdock when an agent opens a customer from a ticket."""
    _, secret = config()
    try:
        claims = jwt.decode(token or "", secret, algorithms=["HS256"], audience="noxdock-sso", issuer="noxdock",
                            options={"require": ["exp", "grant_id"]})
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="This support link is invalid or expired — open it again from Noxdock")
    return claims


def read_login(token: str) -> dict:
    """A colleague signing in on their OWN Clara account from Noxdock: one minute, one time (jti), audience noxdock-login."""
    _, secret = config()
    try:
        claims = jwt.decode(token or "", secret, algorithms=["HS256"], audience="noxdock-login", issuer="noxdock",
                            options={"require": ["exp", "iat", "jti", "email"]})
    except jwt.PyJWTError:
        raise HTTPException(status_code=401, detail="This sign-in link is invalid or expired — open Clara again from Noxdock")
    if claims["exp"] - claims["iat"] > 120:
        raise HTTPException(status_code=401, detail="This sign-in link is not valid")
    return claims


# ── Koodh Support staff and network admins only come in through Noxdock (VPN, 2FA and clocked in) ───
# Closed from the first time one of them came in that way, so nobody is locked out before it works. It then stays
# closed. Emergency (Noxdock gone): take NOXDOCK_SECRET out of Clara's environment.
VIA_NOXDOCK = "noxdock_login"
STAFF_FLAGS = ("is_network_admin", "is_system_admin", "is_primary_network_admin", "is_support_staff", "noxdock_linked")
THROUGH_NOXDOCK = "Network admins and Koodh Support sign in through Noxdock, on the Koodh VPN"
_closed = {"at": 0.0, "value": False}
CLOSED_CHECK_SECONDS = 30


def is_staff(user: Optional[dict]) -> bool:
    """Rights on the whole platform, or linked to a Noxdock colleague. Admins of a site are not."""
    return any((user or {}).get(f) for f in STAFF_FLAGS)


async def closed() -> bool:
    """Is every other way in closed for staff? Once closed it is remembered; before that it is looked up every 30 s."""
    if not enabled():
        return False
    if not _closed["value"] and time.time() - _closed["at"] > CLOSED_CHECK_SECONDS:
        from database import db
        _closed.update(at=time.time(), value=bool(await db.settings.find_one({"_id": "noxdock_signin", "closed_at": {"$ne": None}}, {"_id": 1})))
    return _closed["value"]


async def close_other_ways(user: dict) -> None:
    from datetime import datetime, timezone
    from database import db
    # a colleague with only a site of their own proves nothing for the network admins
    if any(user.get(f) for f in STAFF_FLAGS if f != "noxdock_linked") and not await closed():
        await db.settings.update_one({"_id": "noxdock_signin"}, {"$set": {"closed_at": datetime.now(timezone.utc).isoformat(), "by": user["id"]}}, upsert=True)
        _closed.update(at=time.time(), value=True)


async def session_allowed(session: dict, *people) -> bool:
    """people: the account the session belongs to and, when switched to somebody else, that person too.
    Staff rights, own or borrowed, need a session that came from Noxdock and whose owner is still linked there."""
    if not any(is_staff(p) for p in people) or not await closed():
        return True
    return session.get("auth_method") == VIA_NOXDOCK and bool((people[0] or {}).get("noxdock_linked"))


def safe_next(path) -> str:
    """The page they were on their way to in Clara; anything that could lead elsewhere becomes the start page."""
    import re
    path = str(path or "")
    return path if len(path) <= 600 and re.match(r"^/(?![/\\])[^\s\\]*$", path) else "/"


async def grant_active(grant_id: str, force: bool = False) -> bool:
    """Is this support grant still valid in Noxdock? Asked at most once a minute per grant."""
    now = time.time()
    hit = _grant_cache.get(grant_id)
    if hit and not force and now - hit[0] < GRANT_CHECK_SECONDS:
        return hit[1]
    try:
        st = await signed("GET", f"/api/integrations/grants/{grant_id}", timeout=8)
        active = bool(st.get("active"))
    except HTTPException as e:
        active = False if e.status_code in (401, 403, 404) else (hit[1] if hit else False)
    _grant_cache[grant_id] = (now, active)
    return active


async def report(grant_id: str, action: str, detail: str = ""):
    """Tell Noxdock what the agent did (lands in the ticket and Noxdock's audit log). Never blocks the action."""
    try:
        await signed("POST", f"/api/integrations/grants/{grant_id}/events", {"action": action[:80], "detail": detail[:500]}, timeout=6)
    except Exception:  # noqa: BLE001
        pass
