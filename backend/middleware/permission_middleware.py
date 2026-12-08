"""Permission enforcement middleware — maps API routes to required permissions."""
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import JSONResponse
from database import db
from datetime import datetime, timezone
import jwt
import logging

logger = logging.getLogger("permissions.middleware")

# Map URL prefix patterns to (feature, action) tuples
# Method-based: GET=view, POST=create, PUT/PATCH=edit, DELETE=delete
ROUTE_PERMISSIONS = {
    "/api/shows": "shows",
    "/api/content": "content_library",
    "/api/media": "media_library",
    "/api/calendar": "calendar",
    "/api/team-chat": "team_chat",
    "/api/rds-settings": "rds_settings",
    "/api/rds-builder": "rds_builder",
    "/api/sites": "sites",
    "/api/users": "team_settings",
    "/api/wordpress": "wordpress",
    "/api/calls": "call_studio",
    "/api/social": "content_library",
}

# Paths that skip permission checks (auth, health, public, etc.)
SKIP_PREFIXES = (
    "/api/auth",
    "/api/health",
    "/api/main-sites",
    "/api/firewall",
    "/api/roles",
    "/api/tickets",
    "/api/public",
    "/api/rds/",
    "/api/rds-builder/output",
    "/api/uploads",
    "/api/share",
    "/api/config",
    "/api/backups",
    "/api/devtools",
    "/api/calls/join",  # Public call join
    "/api/users/network-admins",  # Network admin management
    "/api/users/me",  # User preferences
    "/api/notifications",  # Notification config (has own auth)
)

# Features that share permission scope — if a user has permission for ANY
# feature in the group, the action is allowed.  For instance, shows
# scheduled on the calendar can be edited when the role has either the
# "shows" or the "calendar" edit right.
FEATURE_ALIASES = {
    "shows": ["calendar"],
    "calendar": ["shows"],
}

METHOD_TO_ACTION = {
    "GET": "view",
    "HEAD": "view",
    "OPTIONS": "view",
    "POST": "create",
    "PUT": "edit",
    "PATCH": "edit",
    "DELETE": "delete",
}


def feature_for_path(path: str):
    """The permission feature a route belongs to, or None."""
    # Show management sub-routes (titles, studios) have their own feature
    if "/shows/titles" in path or "/shows/studios" in path:
        return "show_management"
    # Content approval sub-routes map to `content_approval`, not the whole
    # library, so admins can grant approve/reject rights on their own.
    if path.startswith("/api/content/pending-approval") or path.startswith("/api/content/admin/pending-approval") or path.endswith("/approval"):
        return "content_approval"
    if "/rundown" in path:
        return "rundown"
    for prefix, feat in ROUTE_PERMISSIONS.items():
        if path.startswith(prefix):
            return feat
    return None


class PermissionMiddleware(BaseHTTPMiddleware):
    def __init__(self, app, jwt_secret: str, jwt_algorithm: str = "HS256"):
        super().__init__(app)
        self.jwt_secret = jwt_secret
        self.jwt_algorithm = jwt_algorithm

    async def _log_denial(self, user_id, email, role_slug, main_site_id, feature, action, path, method, ip):
        """Log a permission denial to the audit collection."""
        try:
            await db.permission_audit_logs.insert_one({
                "user_id": user_id,
                "user_email": email,
                "role": role_slug,
                "main_site_id": main_site_id,
                "feature": feature,
                "action": action,
                "path": path,
                "method": method,
                "ip_address": ip,
                "result": "denied",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            })
        except Exception as e:
            logger.error(f"Failed to log permission denial: {e}")

    async def dispatch(self, request, call_next):
        path = request.url.path
        method = request.method

        # Skip non-API, WebSocket, and exempt paths
        if not path.startswith("/api"):
            return await call_next(request)

        if any(path.startswith(prefix) for prefix in SKIP_PREFIXES):
            return await call_next(request)

        # Uploading media is a standard right for every logged-in user.
        if method == "POST" and path.rstrip("/") == "/api/media":
            return await call_next(request)

        feature = feature_for_path(path)
        if not feature:
            return await call_next(request)

        # Get action from HTTP method
        action = METHOD_TO_ACTION.get(method, "view")

        # Extract user from token
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return await call_next(request)

        token = auth_header.split(" ", 1)[1]
        try:
            payload = jwt.decode(token, self.jwt_secret, algorithms=[self.jwt_algorithm])
        except Exception:
            return await call_next(request)

        user_id = payload.get("user_id")
        if not user_id:
            return await call_next(request)

        # Check if network admin (always allowed)
        user = await db.users.find_one(
            {"id": user_id},
            {"_id": 0, "is_network_admin": 1, "is_system_admin": 1, "is_primary_network_admin": 1, "email": 1},
        )
        if user and (user.get("is_network_admin") or user.get("is_system_admin") or user.get("is_primary_network_admin")):
            return await call_next(request)

        user_email = user.get("email", "") if user else ""
        client_ip = request.headers.get("X-Forwarded-For", request.client.host if request.client else "")

        # Get main site context
        main_site_id = request.headers.get("X-Main-Site-ID")
        if not main_site_id:
            return await call_next(request)

        # Get user's role AND per-user custom permission overrides for this main site
        site_access = await db.main_site_users.find_one(
            {"user_id": user_id, "main_site_id": main_site_id},
            {"_id": 0, "role": 1, "custom_permissions": 1},
        )
        if not site_access:
            # SiteAccessMiddleware already refuses non-members; this is the backstop.
            return JSONResponse(status_code=403, content={"detail": "You don't have access to this site"})

        role_slug = site_access.get("role", "viewer")
        overrides = site_access.get("custom_permissions") or {}

        # Admin role always has access
        if role_slug == "admin":
            return await call_next(request)

        # Look up role permissions
        role = await db.roles.find_one(
            {"main_site_id": main_site_id, "slug": role_slug},
            {"_id": 0, "permissions": 1},
        )

        base_perms = role.get("permissions", {}) if role else {}

        # Merge per-user custom overrides on top of the role permissions —
        # mirror services/permissions.py so the middleware never diverges from
        # /auth/me/permissions and the route-level helpers.
        if overrides:
            permissions = {k: dict(v) if isinstance(v, dict) else v for k, v in base_perms.items()}
            for feat_key, action_map in overrides.items():
                if not isinstance(action_map, dict):
                    continue
                if feat_key not in permissions or not isinstance(permissions.get(feat_key), dict):
                    permissions[feat_key] = {}
                for act_key, act_val in action_map.items():
                    if act_key in ("view", "create", "edit", "delete"):
                        permissions[feat_key][act_key] = bool(act_val)
        else:
            permissions = base_perms

        # No role AND no overrides → block mutations, allow reads
        if not role and not overrides:
            if action != "view":
                await self._log_denial(user_id, user_email, role_slug, main_site_id, feature, action, path, method, client_ip)
                return JSONResponse(
                    status_code=403,
                    content={"detail": f"No permission to {action} {feature}"},
                )
            return await call_next(request)

        feature_perms = permissions.get(feature, {})

        # Check primary feature permission
        if feature_perms.get(action, False):
            return await call_next(request)

        # Check alias features (e.g. "calendar" also grants access to "shows" and vice versa)
        for alias_feature in FEATURE_ALIASES.get(feature, []):
            alias_perms = permissions.get(alias_feature, {})
            if alias_perms.get(action, False):
                return await call_next(request)

        # Everyone may remove their own media uploads.
        if feature == "media_library" and method == "DELETE" and path.count("/") == 3:
            own = await db.media_assets.find_one({"id": path.rsplit("/", 1)[-1], "uploaded_by": user_id}, {"_id": 1})
            if own:
                return await call_next(request)

        await self._log_denial(user_id, user_email, role_slug, main_site_id, feature, action, path, method, client_ip)
        return JSONResponse(
            status_code=403,
            content={"detail": f"You don't have {action} permission for {feature}"},
        )
