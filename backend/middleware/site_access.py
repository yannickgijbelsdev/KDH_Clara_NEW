"""Only accept X-Main-Site-ID for a site the signed-in user belongs to.

Routes read the header through services.main_site_context and use it to
scope their queries. Without this check any signed-in user could send the
ID of another customer's site and read its data. Checking it here, once,
covers every route that uses the header.

System admins may open every site, network (environment) admins the sites
in their environments; everyone else needs a row in main_site_users for that
site. The rule lives in services/site_scope.py. A request without a valid access token is
left alone: the route's own auth answers it.
"""
import time

import jwt
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse

from database import db

ADMIN_FLAGS = ("is_network_admin", "is_system_admin", "is_primary_network_admin")

# Every API call carries the header, so answers are kept for a short while.
# A removed member loses access within CACHE_SECONDS.
CACHE_SECONDS = 30
_cache = {}


async def may_open_site(user_id: str, main_site_id: str) -> bool:
    key = (user_id, main_site_id)
    hit = _cache.get(key)
    now = time.monotonic()
    if hit and now - hit[1] < CACHE_SECONDS:
        return hit[0]
    allowed = await _may_open_site(user_id, main_site_id)
    if len(_cache) > 10000:
        _cache.clear()
    _cache[key] = (allowed, now)
    return allowed


async def _may_open_site(user_id: str, main_site_id: str) -> bool:
    user = await db.users.find_one({"id": user_id}, {"_id": 0, "id": 1, **{f: 1 for f in ADMIN_FLAGS}})
    if not user:
        return False
    # Same rule as the site lists: system admins everywhere, environment
    # admins in their environments, everyone else where they have a role.
    from services.site_scope import can_open_site
    return await can_open_site(user, main_site_id)


class SiteAccessMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, jwt_secret: str, jwt_algorithm: str = "HS256"):
        super().__init__(app)
        self.jwt_secret = jwt_secret
        self.jwt_algorithm = jwt_algorithm

    async def dispatch(self, request, call_next):
        main_site_id = request.headers.get("X-Main-Site-ID")
        if not main_site_id or not request.url.path.startswith("/api"):
            return await call_next(request)

        auth = request.headers.get("Authorization", "")
        if not auth.startswith("Bearer "):
            return await call_next(request)
        try:
            payload = jwt.decode(auth[7:], self.jwt_secret, algorithms=[self.jwt_algorithm])
        except jwt.PyJWTError:
            return await call_next(request)
        user_id = payload.get("user_id")
        if not user_id:
            return await call_next(request)

        if not await may_open_site(user_id, main_site_id):
            return JSONResponse(status_code=403, content={"detail": "You don't have access to this site"})

        request.state.main_site_id = main_site_id
        return await call_next(request)
