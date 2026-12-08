"""Country allow-list enforcement per server (main site) with temporary per-user exceptions."""
import ipaddress
import time
from datetime import datetime, timezone

from database import db
from services.firewall_service import get_firewall_settings, get_geo_info, log_security_event

DEFAULT_ALLOWED_COUNTRIES = ["BE"]
GLOBAL_POLICY_ID = "__global__"
_CACHE_TTL = 30
_exceptions_cache = {}
_user_sites_cache = {}
_all_sites_cache = {"ts": 0, "ids": []}
_log_throttle = {}


def _is_public(ip: str) -> bool:
    try:
        return ipaddress.ip_address(ip).is_global
    except ValueError:
        return False


def site_geo_policy(settings: dict) -> tuple[bool, list]:
    enabled = settings.get("geo_allowlist_enabled", True)
    allowed = [c.upper() for c in (settings.get("allowed_countries") or DEFAULT_ALLOWED_COUNTRIES)]
    return enabled, allowed


def invalidate_geo_caches(user_id: str = None):
    if user_id:
        _exceptions_cache.pop(user_id, None)
        _user_sites_cache.pop(user_id, None)
        _user_sites_cache.pop(f"direct:{user_id}", None)
    else:
        _exceptions_cache.clear()
        _user_sites_cache.clear()
        _all_sites_cache["ts"] = 0


async def active_exceptions(user_id: str) -> list:
    cached = _exceptions_cache.get(user_id)
    if cached and time.time() - cached[0] < _CACHE_TTL:
        return cached[1]
    now = datetime.now(timezone.utc).isoformat()
    docs = await db.geo_exceptions.find(
        {"user_id": user_id, "active": True, "starts_at": {"$lte": now}, "ends_at": {"$gt": now}},
        {"_id": 0},
    ).to_list(50)
    _exceptions_cache[user_id] = (time.time(), docs)
    return docs


async def _sites_for_user(user: dict) -> list:
    uid = user.get("id")
    cached = _user_sites_cache.get(uid)
    if cached and time.time() - cached[0] < _CACHE_TTL:
        return cached[1]
    rows = await db.main_site_users.find({"user_id": uid}, {"_id": 0, "main_site_id": 1}).to_list(200)
    ids = [r["main_site_id"] for r in rows if r.get("main_site_id")]
    if not ids and (user.get("is_network_admin") or user.get("is_system_admin")):
        if time.time() - _all_sites_cache["ts"] > _CACHE_TTL:
            sites = await db.main_sites.find({}, {"_id": 0, "id": 1}).to_list(500)
            _all_sites_cache.update(ts=time.time(), ids=[s["id"] for s in sites])
        ids = _all_sites_cache["ids"]
    _user_sites_cache[uid] = (time.time(), ids)
    return ids


async def _has_direct_membership(user_id: str) -> bool:
    cached = _user_sites_cache.get(f"direct:{user_id}")
    if cached and time.time() - cached[0] < _CACHE_TTL:
        return cached[1]
    has = await db.main_site_users.count_documents({"user_id": user_id}, limit=1) > 0
    _user_sites_cache[f"direct:{user_id}"] = (time.time(), has)
    return has


async def check_geo_access(ip: str, user: dict, main_site_id: str = None, strict_unknown: bool = False) -> dict:
    """Return {allowed, country_code, country_name, reason, via_exception, site_id}.

    strict_unknown: fail closed when a public IP cannot be located (used for logins).
    """
    geo = await get_geo_info(ip)
    cc = (geo.get("country_code") or "XX").upper()
    base = {"country_code": cc, "country_name": geo.get("country_name", ""), "city": geo.get("city", "")}

    user_sites = await _sites_for_user(user) if user.get("id") else []
    admin_scope = bool(user.get("id")) and not await _has_direct_membership(user["id"]) and bool(user_sites)
    # Only honour the client-supplied site header for sites the user actually belongs to
    site_ids = [main_site_id] if main_site_id and main_site_id in user_sites else user_sites
    base["site_id"] = site_ids[0] if site_ids else None
    if not site_ids:
        site_ids = [GLOBAL_POLICY_ID]

    if cc == "XX":
        if strict_unknown and _is_public(ip):
            return {**base, "allowed": False, "reason": "unknown_location", "via_exception": False,
                    "country_name": "an unknown location"}
        return {**base, "allowed": True, "reason": "unknown_location", "via_exception": False}
    policies = [site_geo_policy(await get_firewall_settings(sid)) for sid in site_ids]
    if admin_scope and len(site_ids) > 1:
        # Platform admins (no station membership): a server with the block switched off must not
        # open every server, so only explicit allow-lists count
        country_ok = any(en and cc in allowed for en, allowed in policies) or not any(en for en, _ in policies)
    else:
        country_ok = any(not en or cc in allowed for en, allowed in policies)
    if country_ok:
        return {**base, "allowed": True, "reason": "allowed_country", "via_exception": False}

    for exc in await active_exceptions(user.get("id")):
        countries = [c.upper() for c in exc.get("countries", [])]
        if cc in countries or "*" in countries:
            return {**base, "allowed": True, "reason": "temporary_exception", "via_exception": True,
                    "exception_id": exc.get("id"), "exception_ends_at": exc.get("ends_at")}

    return {**base, "allowed": False, "reason": "country_not_allowed", "via_exception": False}


async def log_geo_block(event_type: str, ip: str, user: dict, result: dict, main_site_id: str = None, path: str = ""):
    key = f"{event_type}:{ip}:{user.get('id')}"
    if time.time() - _log_throttle.get(key, 0) < 300:
        return
    _log_throttle[key] = time.time()
    await log_security_event(event_type, ip, main_site_id, {
        "country": result.get("country_code"), "country_name": result.get("country_name"),
        "path": path, "reason": f"Country not allowed: {result.get('country_name') or result.get('country_code')}",
    }, user_id=user.get("id"), user_email=user.get("email"))


def geo_block_message(result: dict) -> str:
    name = result.get("country_name") or result.get("country_code")
    return (f"GEO_BLOCKED: Clara is not accessible from {name}. "
            "Ask your administrator for a temporary exception.")
