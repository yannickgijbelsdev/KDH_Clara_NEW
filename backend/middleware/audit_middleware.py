"""Audit trail middleware: records every authenticated state-changing API call (who, what, when, result)."""
import asyncio
import logging
import time
import uuid
from datetime import datetime, timezone

import jwt
from starlette.middleware.base import BaseHTTPMiddleware

from database import db
from services.audit import get_client_ip

logger = logging.getLogger("audit.middleware")

MUTATING_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
# High-frequency or separately-audited endpoints (login/logout/uploads are logged by their handlers)
SKIP_FRAGMENTS = (
    "/auth/login", "/auth/logout", "/chunk", "/heartbeat", "/presence", "/ping", "/typing",
    "/mark-read", "/read-all", "/signal", "/track", "/autosave", "/progress", "/exchange-token",
    "/qr/", "/public/", "/news-api/", "/webhooks/", "/voice-support/transcript",
)
_user_cache = {}


async def _user_identity(user_id: str) -> dict:
    cached = _user_cache.get(user_id)
    if cached and time.time() - cached[0] < 300:
        return cached[1]
    u = await db.users.find_one({"id": user_id}, {"_id": 0, "name": 1, "email": 1, "team_id": 1}) or {}
    _user_cache[user_id] = (time.time(), u)
    return u


async def _write(entry: dict, denied: bool):
    try:
        await db.audit_logs.insert_one(entry)
        if denied:
            from services.firewall_service import log_security_event
            await log_security_event(
                "authorization_denied", entry["ip_address"], entry.get("main_site_id"),
                {"path": entry["details"]["path"], "method": entry["details"]["method"],
                 "status": entry["details"]["status"]},
                user_id=entry.get("user_id"), user_email=entry.get("user_email"),
            )
    except Exception as e:  # noqa: BLE001
        logger.debug("audit write failed: %s", e)


class AuditMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, jwt_secret: str, jwt_algorithm: str):
        super().__init__(app)
        self.jwt_secret = jwt_secret
        self.jwt_algorithm = jwt_algorithm

    async def dispatch(self, request, call_next):
        response = await call_next(request)
        path = request.url.path
        if request.method not in MUTATING_METHODS or not path.startswith("/api"):
            return response
        if any(f in path for f in SKIP_FRAGMENTS):
            return response
        auth = request.headers.get("authorization", "")
        if not auth.startswith("Bearer "):
            return response
        try:
            payload = jwt.decode(auth.split(" ", 1)[1], self.jwt_secret, algorithms=[self.jwt_algorithm])
        except jwt.PyJWTError:
            return response
        user_id = payload.get("user_id")
        if not user_id or payload.get("purpose"):
            return response

        who = await _user_identity(user_id)
        route = request.scope.get("route")
        template = getattr(route, "path", None) or path
        status = response.status_code
        entry = {
            "id": str(uuid.uuid4()),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "action": f"{request.method} {template}",
            "category": "change",
            "user_id": user_id,
            "user_name": who.get("name"),
            "user_email": who.get("email"),
            "team_id": who.get("team_id"),
            "main_site_id": request.headers.get("X-Main-Site-ID"),
            "ip_address": get_client_ip(request),
            "details": {
                "method": request.method, "path": path, "status": status,
                "result": "success" if status < 400 else "failed",
                "impersonated_by": payload.get("impersonated_by"),
            },
            "target_type": "api",
            "target_id": None,
            "target_name": template,
        }
        asyncio.create_task(_write(entry, status in (401, 403)))
        return response
