"""Authentication helpers and dependencies."""
from fastapi import HTTPException, Depends, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
from datetime import datetime, timezone
import bcrypt
import jwt
import secrets
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError

from database import db, JWT_SECRET, JWT_ALGORITHM, JWT_EXPIRATION_HOURS
from services import noxdock

security = HTTPBearer(auto_error=False)


_ph = PasswordHasher()  # Argon2id, random 16-byte salt per hash
_DUMMY_HASH = _ph.hash(secrets.token_urlsafe(16))

SENSITIVE_USER_FIELDS = (
    "password_hash", "totp_secret", "totp_secret_pending", "backup_codes_hashed",
    "backup_codes_pending", "reset_temp_hash", "temp_password", "totp_last_code",
)

# Paths a logged-in user may reach before 2FA is configured
MFA_SETUP_ALLOWED_PREFIXES = (
    "/api/auth/me", "/api/auth/2fa/", "/api/auth/logout", "/api/auth/change-password",
    "/api/branding", "/api/auth/subdomain-config", "/api/security-center/connection",
)


def hash_password(password: str) -> str:
    return _ph.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    if not hashed:
        return False
    try:
        if hashed.startswith("$argon2"):
            return _ph.verify(hashed, password)
        if hashed.startswith("$2"):
            return bcrypt.checkpw(password.encode('utf-8'), hashed.encode('utf-8'))
    except (VerificationError, InvalidHashError, ValueError):
        return False
    return False


def password_needs_rehash(hashed: str) -> bool:
    if not hashed or not hashed.startswith("$argon2"):
        return True
    try:
        return _ph.check_needs_rehash(hashed)
    except InvalidHashError:
        return True


def dummy_verify(password: str) -> None:
    """Equalise timing for unknown accounts (prevents account enumeration)."""
    try:
        _ph.verify(_DUMMY_HASH, password)
    except VerificationError:
        pass


def create_token(user_id: str, expires_minutes: int = None, session_id: str = None, purpose: str = None,
                 impersonated_by: str = None) -> tuple[str, float]:
    """Create JWT token and return token + expiration timestamp.
    
    Args:
        user_id: The user ID to encode in the token
        expires_minutes: Optional override for expiration time in minutes.
                        If not provided, uses JWT_EXPIRATION_HOURS from config.
        session_id: Optional session ID to include in the token payload.
    """
    if expires_minutes:
        exp_timestamp = datetime.now(timezone.utc).timestamp() + (expires_minutes * 60)
    else:
        exp_timestamp = datetime.now(timezone.utc).timestamp() + (JWT_EXPIRATION_HOURS * 3600)
    
    payload = {
        'user_id': user_id,
        'exp': exp_timestamp,
        'type': 'purpose' if purpose else 'access',
    }
    if impersonated_by:
        payload['impersonated_by'] = impersonated_by
    if session_id:
        payload['session_id'] = session_id
    if purpose:
        payload['purpose'] = purpose
    token = jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)
    return token, exp_timestamp


def decode_token(token: str) -> dict:
    try:
        return jwt.decode(token, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Invalid token")


def generate_temp_password() -> str:
    return secrets.token_urlsafe(12)


async def resolve_access_token(token: str) -> dict:
    """The user behind a session access token, or HTTPException.

    The same rules apply everywhere a token comes in (header, websocket,
    signed file link): only `access` tokens bound to a live session, not the
    temporary 2FA or purpose tokens, and not for a blocked user. 2FA
    enrolment is checked by the callers, because the setup flow itself is
    allowed without it.
    """
    payload = decode_token(token)
    if payload.get('purpose') or payload.get('type') != 'access' or not payload.get('session_id'):
        # Only session-bound access tokens are accepted (2FA step-up / refresh / legacy tokens are not)
        raise HTTPException(status_code=401, detail="Invalid token")
    user = await db.users.find_one({"id": payload['user_id']}, {"_id": 0})
    if not user:
        raise HTTPException(status_code=401, detail="User not found")
    if user.get('is_blocked'):
        raise HTTPException(status_code=403, detail="Account is blocked. Contact your administrator.")
    session = await db.sessions.find_one({"id": payload['session_id']}, {"_id": 0, "active": 1, "expires_at": 1, "noxdock_grant": 1, "auth_method": 1})
    if not session or not session.get("active", True) or session.get("expires_at", "") < datetime.now(timezone.utc).isoformat():
        raise HTTPException(status_code=401, detail="Session expired or terminated")
    if session.get("noxdock_grant"):
        # A Koodh Support agent with rights from a Noxdock ticket: only while Noxdock says the grant is active.
        from routers.noxdock import end_if_revoked
        if not user.get("is_noxdock_support") or await end_if_revoked(session, user):
            raise HTTPException(status_code=401, detail="Your Koodh Support rights on this site have ended")
    # Check impersonation: verify the impersonating admin still has an active session.
    # NOTE: include `id` in the projection so the returned dict is never an empty
    # {} when the admin has no `is_blocked` field set — an empty dict evaluates
    # as falsy in Python which previously triggered a false 401 and bounced the
    # frontend back to /login right after switch-user.
    impersonated_by = payload.get('impersonated_by')
    admin_user = None
    if impersonated_by:
        admin_user = await db.users.find_one(
            {"id": impersonated_by},
            {"_id": 0, "id": 1, "is_blocked": 1, **{f: 1 for f in noxdock.STAFF_FLAGS}},
        )
        if admin_user is None or admin_user.get('is_blocked'):
            raise HTTPException(status_code=401, detail="Impersonation session expired")
    if not session.get("noxdock_grant") and not await noxdock.session_allowed(session, *([admin_user, user] if admin_user else [user])):
        raise HTTPException(status_code=401, detail=noxdock.THROUGH_NOXDOCK)
    via_noxdock = session.get("auth_method") == noxdock.VIA_NOXDOCK
    user['totp_enabled'] = bool(user.get('totp_enabled') and user.get('totp_secret'))
    user['_impersonated'] = bool(impersonated_by) or bool(session.get("noxdock_grant")) or via_noxdock  # 2FA was done in Noxdock
    user['via_noxdock'] = via_noxdock
    for field in SENSITIVE_USER_FIELDS:
        user.pop(field, None)
    # Ensure is_network_admin field exists (defaults to False)
    if 'is_network_admin' not in user:
        user['is_network_admin'] = False
    # Ensure is_system_admin field exists (defaults to False)
    if 'is_system_admin' not in user:
        user['is_system_admin'] = False
    # Network admins who are primary are always system admins
    if user.get('is_primary_network_admin') and not user.get('is_system_admin'):
        user['is_system_admin'] = True
    # System admins are always network admins
    if user.get('is_system_admin'):
        user['is_network_admin'] = True
    return user


def _two_factor_done(user: dict) -> bool:
    return user['totp_enabled'] or user['_impersonated']


async def get_current_user(request: Request, credentials: HTTPAuthorizationCredentials = Depends(security)):
    if not credentials or not credentials.credentials:
        raise HTTPException(status_code=401, detail="Not authenticated", headers={"WWW-Authenticate": "Bearer"})
    user = await resolve_access_token(credentials.credentials)
    # Mandatory 2FA: block everything except the 2FA setup flow until enrolled
    if not _two_factor_done(user):
        path = request.url.path
        if not any(path.startswith(p) for p in MFA_SETUP_ALLOWED_PREFIXES):
            raise HTTPException(status_code=403, detail="2FA_SETUP_REQUIRED: set up two-factor authentication first.")
    user.pop('_impersonated', None)
    return user


async def validate_query_token(token: str) -> dict:
    """For links that carry the token in the URL (?auth=, ?token=): same rules
    as get_current_user, and 2FA must be set up. Raises HTTPException."""
    if not token:
        raise HTTPException(status_code=401, detail="Authentication required")
    user = await resolve_access_token(token)
    if not _two_factor_done(user):
        raise HTTPException(status_code=403, detail="2FA_SETUP_REQUIRED: set up two-factor authentication first.")
    user.pop('_impersonated', None)
    return user


async def authenticate_websocket(token: str):
    """The user for a websocket token, or None (close the socket with 4001)."""
    try:
        return await validate_query_token(token)
    except HTTPException:
        return None


async def require_network_admin(current_user: dict = Depends(get_current_user)):
    """Require network admin or system admin access for multi-site management."""
    if not current_user.get('is_network_admin') and not current_user.get('is_system_admin'):
        raise HTTPException(status_code=403, detail="Network admin access required")
    return current_user


def _is_network_admin(user: dict) -> bool:
    return bool(user.get("is_network_admin") or user.get("is_system_admin"))


async def _site_role(request, user: dict):
    """The user's role on the site in X-Main-Site-ID, or None outside a site."""
    main_site_id = request.headers.get("X-Main-Site-ID") if request else None
    if not main_site_id:
        return None
    access = await db.main_site_users.find_one(
        {"user_id": user["id"], "main_site_id": main_site_id}, {"_id": 0, "role": 1}
    )
    return (access or {}).get("role", "")


async def _has_route_permission(request, user: dict, action: str = None) -> bool:
    """Does the user's role on this site grant the route's feature + action?

    The action defaults to the one the HTTP method stands for. An explicit
    `admin` action on a feature (e.g. content_library.admin) also counts.
    """
    if not request or not request.headers.get("X-Main-Site-ID"):
        return False
    from middleware.permission_middleware import METHOD_TO_ACTION, feature_for_path
    from services.permissions import get_user_permissions, has_permission
    feature = feature_for_path(request.url.path)
    if not feature:
        return False
    permissions = await get_user_permissions(request, user)
    return has_permission(permissions, feature, action or METHOD_TO_ACTION.get(request.method, "view"))


async def _role_allows(request, user: dict, roles) -> bool:
    if _is_network_admin(user):
        return True
    site_role = await _site_role(request, user)
    return (site_role if site_role is not None else user.get("role")) in roles


async def require_admin(request: Request = None, current_user: dict = Depends(get_current_user)):
    """Admin on the current site (or, outside a site, the admin role).

    A role that may create or edit a feature is not an admin of it; that
    takes the admin role on the site or an explicit `<feature>.admin` right.
    """
    if await _role_allows(request, current_user, ("admin",)):
        return current_user
    if await _has_route_permission(request, current_user, "admin"):
        return current_user
    raise HTTPException(status_code=403, detail="Admin access required")


async def require_editor_or_admin(request: Request = None, current_user: dict = Depends(get_current_user)):
    """Editors, News Admins, and Admins have full content editing access."""
    if await _role_allows(request, current_user, ("admin", "news_admin", "editor")):
        return current_user
    if await _has_route_permission(request, current_user):
        return current_user
    raise HTTPException(status_code=403, detail="Editor or admin access required")


async def require_upload_access(current_user: dict = Depends(get_current_user)):
    """Uploading audio, video and images is a standard right for every logged-in user."""
    return current_user


async def require_can_approve_content(request: Request = None, current_user: dict = Depends(get_current_user)):
    """Only Admins and News Admins can approve/reject content."""
    if await _role_allows(request, current_user, ("admin", "news_admin")):
        return current_user
    if await _has_route_permission(request, current_user):
        return current_user
    raise HTTPException(status_code=403, detail="Content approval access required")


async def require_can_edit_content(request: Request = None, current_user: dict = Depends(get_current_user)):
    """Editors, News Admins, Presenters, and Admins can manage content/media."""
    if await _role_allows(request, current_user, ("admin", "news_admin", "editor", "presenter")):
        return current_user
    if await _has_route_permission(request, current_user):
        return current_user
    raise HTTPException(status_code=403, detail="Content editing access required")


async def check_show_assignment(show_id: str, user: dict) -> bool:
    """Check if user is assigned to a show (legacy shows model)."""
    if user.get('role') == 'admin':
        return True
    # Editors and News Admins can always edit shows
    if user.get('role') in ['editor', 'news_admin']:
        return True
    assignment = await db.show_assignments.find_one({
        "show_id": show_id,
        "user_id": user['id']
    })
    return assignment is not None


async def require_show_edit_permission(show_id: str, user: dict):
    """Check if user can edit a show (admin, news_admin, editor, or assigned presenter)."""
    if user.get('role') == 'admin':
        return True
    if user.get('role') in ['editor', 'news_admin']:
        return True
    if user.get('role') in ['presenter']:
        # Check if assigned to this show
        is_assigned = await check_show_assignment(show_id, user)
        if is_assigned:
            return True
    raise HTTPException(status_code=403, detail="You don't have permission to edit this show")


async def check_occurrence_assignment(occurrence_id: str, user: dict) -> bool:
    """Check if user is assigned to an occurrence's series or the occurrence itself."""
    if user.get('role') == 'admin':
        return True
    
    occurrence = await db.show_occurrences.find_one({"id": occurrence_id})
    if not occurrence:
        return False
    
    if occurrence.get('show_series_id'):
        series_assignment = await db.series_assignments.find_one({
            "series_id": occurrence['show_series_id'],
            "user_id": user['id']
        })
        if series_assignment:
            return True
    
    occ_assignment = await db.occurrence_assignments.find_one({
        "occurrence_id": occurrence_id,
        "user_id": user['id']
    })
    return occ_assignment is not None
