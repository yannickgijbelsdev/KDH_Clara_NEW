"""Only accept X-Main-Site-ID for a site the signed-in user belongs to.

Routes read the header through services.main_site_context and use it to
scope their queries. Without this check any signed-in user could send the
ID of another customer's site and read its data. Checking it here, once,
covers every route that uses the header.

System admins may open every site, network (environment) admins the sites
in their environments; everyone else needs a row in main_site_users for that
site. The rule lives in services/site_scope.py. A request without a valid access token is
left alone: the route's own auth answers it.

Two more holes are closed here for the same reason, once for every route:

* No header: many lists then have no site to filter on and would show every
  customer's. People with one site get that site; with more sites those lists
  (NEEDS_SITE) answer 400. Network admins are left alone, their pages work
  across sites.
* The ID of something of another site in the address (OWNED): 404, whatever
  the header says. What has no site (older items) stays reachable.
"""
import re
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

# Address → the collection that says which site the item belongs to. First match counts.
OWNED = [(re.compile(rf"^/api/{path}(?:/|$)"), name) for path, name in (
    (r"content/([^/]+)", "content_items"),
    (r"shows/studios/([^/]+)", "studios"),
    (r"shows/([^/]+)", "shows"),
    (r"series/([^/]+)", "show_series"),
    (r"occurrences/([^/]+)", "show_occurrences"),
    (r"media/folders/([^/]+)", "media_folders"),
    (r"media/([^/]+)", "media_assets"),
    (r"rds-builder/scheduled-texts/[^/]+/([^/]+)", "rds_scheduled_texts"),
    (r"sites/([^/]+)", "sites"),
    (r"xml-imports/api-keys/([^/]+)", "xml_api_keys"),
    (r"xml-imports/([^/]+)", "xml_imports"),
)]

# Lists that hold everybody's items when no site is given.
NEEDS_SITE = re.compile(r"^/api/(content|media/folders(/tree)?|bookings(/rooms)?|qr-article-options|videos/schedule/overview|xml-imports)/?$")


async def owner_site(path: str):
    """The site of the item this address is about, or None."""
    for pattern, name in OWNED:
        m = pattern.match(path)
        if m:
            item = await db[name].find_one({"id": m[1]}, {"_id": 0, "main_site_id": 1})
            return (item or {}).get("main_site_id")
    return None


async def only_site(user_id: str):
    """(the site to use, must they choose?) for somebody who sent no site."""
    user = await db.users.find_one({"id": user_id}, {"_id": 0, "id": 1, **{f: 1 for f in ADMIN_FLAGS}})
    if not user or any(user.get(f) for f in ADMIN_FLAGS):
        return None, False
    from services.site_scope import site_roles
    sites = list(await site_roles(user_id))
    return (sites[0], False) if len(sites) == 1 else (None, True)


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
        path = request.url.path
        if not path.startswith("/api/"):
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

        for asked in {main_site_id, request.query_params.get("main_site_id")} - {None, ""}:
            if not await may_open_site(user_id, asked):
                return JSONResponse(status_code=403, content={"detail": "You don't have access to this site"})
        owner = await owner_site(path)
        if owner and not await may_open_site(user_id, owner):
            return JSONResponse(status_code=404, content={"detail": "Not found"})

        if main_site_id:
            request.state.main_site_id = main_site_id
        else:
            site, choose = await only_site(user_id)
            if choose and NEEDS_SITE.match(path):
                return JSONResponse(status_code=400, content={"detail": "Choose a site first"})
            if site:
                request.scope["headers"] = [*request.scope["headers"], (b"x-main-site-id", site.encode())]
        return await call_next(request)
