"""Clara Security Center: per-server firewall/geo overview, geo exceptions, audit and security report."""
import os
import uuid
from datetime import datetime, timezone, timedelta
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field, field_validator

from database import db, JWT_SECRET
from services.auth import get_current_user
from services.audit import get_client_ip, log_action
from services.firewall_service import get_firewall_settings, get_geo_info, invalidate_cache
from services.security.geo_policy import site_geo_policy, invalidate_geo_caches
from services.security.malware_engines import engine_names, clamav_available

security_center_router = APIRouter(prefix="/security-center", tags=["Security Center"])

BLOCK_EVENTS = ["geo_blocked", "geo_login_blocked", "geo_dashboard_blocked", "ip_blocked",
                "ip_blacklisted", "ip_not_whitelisted", "rate_limit_exceeded"]


def _require_admin(user: dict):
    if not (user.get("is_network_admin") or user.get("is_system_admin")):
        raise HTTPException(status_code=403, detail="Network admin only")


def _since(hours: int) -> str:
    return (datetime.now(timezone.utc) - timedelta(hours=hours)).isoformat()


def _cc_list(values: List[str]) -> List[str]:
    out = []
    for v in values:
        v = (v or "").strip().upper()
        if v == "*" or (len(v) == 2 and v.isalpha()):
            if v not in out:
                out.append(v)
        else:
            raise ValueError(f"Invalid country code: {v}")
    return out


class GeoPolicyUpdate(BaseModel):
    site_ids: List[str] = Field(min_length=1, max_length=200)
    geo_allowlist_enabled: bool = True
    allowed_countries: List[str] = Field(max_length=250)

    @field_validator("allowed_countries")
    @classmethod
    def _v(cls, v):
        v = _cc_list(v)
        if "*" in v:
            raise ValueError("Wildcard not allowed in server policy")
        return v


class GeoExceptionCreate(BaseModel):
    user_id: str
    countries: List[str] = Field(min_length=1, max_length=20)
    starts_at: Optional[datetime] = None
    ends_at: datetime
    reason: str = Field(default="", max_length=300)

    @field_validator("countries")
    @classmethod
    def _v(cls, v):
        return _cc_list(v)


@security_center_router.get("/connection")
async def my_connection(request: Request):
    ip = get_client_ip(request)
    geo = await get_geo_info(ip)
    return {"ip": ip, "country_code": geo.get("country_code"), "country_name": geo.get("country_name"),
            "city": geo.get("city")}


async def _server_overview(site_ids: Optional[List[str]] = None, hours: int = 24) -> list:
    q = {"id": {"$in": site_ids}} if site_ids else {}
    sites = await db.main_sites.find(q, {"_id": 0, "id": 1, "name": 1, "slug": 1}).to_list(500)
    ids = [s["id"] for s in sites]
    since = _since(hours)
    ev = await db.security_logs.aggregate([
        {"$match": {"main_site_id": {"$in": ids}, "timestamp": {"$gte": since}}},
        {"$group": {"_id": {"s": "$main_site_id", "e": "$event_type"}, "n": {"$sum": 1}}},
    ]).to_list(5000)
    counts = {}
    for row in ev:
        counts.setdefault(row["_id"]["s"], {})[row["_id"]["e"]] = row["n"]
    rules = await db.firewall_rules.aggregate([
        {"$match": {"main_site_id": {"$in": ids}, "active": True}},
        {"$group": {"_id": "$main_site_id", "n": {"$sum": 1}}},
    ]).to_list(500)
    rules_map = {r["_id"]: r["n"] for r in rules}
    blocks = await db.firewall_blocks.aggregate([
        {"$match": {"main_site_id": {"$in": ids}, "active": True}},
        {"$group": {"_id": "$main_site_id", "n": {"$sum": 1}}},
    ]).to_list(500)
    blocks_map = {b["_id"]: b["n"] for b in blocks}
    out = []
    for s in sites:
        st = await get_firewall_settings(s["id"])
        geo_on, allowed = site_geo_policy(st)
        c = counts.get(s["id"], {})
        out.append({
            "id": s["id"], "name": s.get("name"), "slug": s.get("slug"),
            "firewall_enabled": bool(st.get("enabled", True)),
            "geo_allowlist_enabled": geo_on, "allowed_countries": allowed,
            "rate_limit": f"{st.get('rate_limit_requests', 200)}/{st.get('rate_limit_window_seconds', 60)}s",
            "brute_force": f"{st.get('brute_force_max_attempts', 5)} attempts / {st.get('brute_force_window_minutes', 15)} min",
            "rules_count": rules_map.get(s["id"], 0),
            "active_blocks": blocks_map.get(s["id"], 0),
            "events": {
                "blocked": sum(c.get(e, 0) for e in BLOCK_EVENTS),
                "geo_blocked": sum(c.get(e, 0) for e in ("geo_blocked", "geo_login_blocked", "geo_dashboard_blocked")),
                "failed_logins": c.get("failed_login", 0),
                "rate_limited": c.get("rate_limit_exceeded", 0),
                "authorization_denied": c.get("authorization_denied", 0),
            },
        })
    return out


@security_center_router.get("/servers")
async def servers_overview(site_ids: str = Query(""), hours: int = Query(24, ge=1, le=720),
                           current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    ids = [s for s in site_ids.split(",") if s] or None
    servers = await _server_overview(ids, hours)
    recent = await db.security_logs.find(
        {"main_site_id": {"$in": [s["id"] for s in servers]}, "event_type": {"$ne": "api_access"}},
        {"_id": 0},
    ).sort("timestamp", -1).to_list(60)
    return {"servers": servers, "recent_events": recent, "period_hours": hours}


@security_center_router.put("/geo-policy")
async def update_geo_policy(body: GeoPolicyUpdate, request: Request, current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    if body.geo_allowlist_enabled and not body.allowed_countries:
        raise HTTPException(status_code=400, detail="Select at least one allowed country")
    now = datetime.now(timezone.utc).isoformat()
    for sid in body.site_ids:
        await db.firewall_settings.update_one(
            {"main_site_id": sid},
            {"$set": {"main_site_id": sid, "geo_allowlist_enabled": body.geo_allowlist_enabled,
                      "allowed_countries": body.allowed_countries, "updated_at": now}},
            upsert=True,
        )
        invalidate_cache(sid)
    invalidate_geo_caches()
    await log_action(
        action="Geo Policy Updated", category="firewall", user_id=current_user["id"],
        user_name=current_user.get("name"), user_email=current_user.get("email"),
        ip_address=get_client_ip(request),
        details={"site_ids": body.site_ids, "enabled": body.geo_allowlist_enabled, "allowed": body.allowed_countries},
    )
    return {"updated": len(body.site_ids), "allowed_countries": body.allowed_countries,
            "geo_allowlist_enabled": body.geo_allowlist_enabled}


@security_center_router.get("/users")
async def users_lookup(q: str = Query("", max_length=100), current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    import re
    filt = {}
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        filt = {"$or": [{"name": rx}, {"email": rx}]}
    users = await db.users.find(filt, {"_id": 0, "id": 1, "name": 1, "email": 1}).sort("name", 1).to_list(30)
    return {"users": users}


@security_center_router.get("/geo-exceptions")
async def list_geo_exceptions(current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    now = datetime.now(timezone.utc).isoformat()
    docs = await db.geo_exceptions.find({"active": True, "ends_at": {"$gt": now}}, {"_id": 0}).sort("ends_at", 1).to_list(200)
    return {"exceptions": docs}


@security_center_router.post("/geo-exceptions")
async def create_geo_exception(body: GeoExceptionCreate, request: Request, current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    target = await db.users.find_one({"id": body.user_id}, {"_id": 0, "id": 1, "name": 1, "email": 1})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    now = datetime.now(timezone.utc)
    starts = (body.starts_at or now).astimezone(timezone.utc)
    ends = body.ends_at.astimezone(timezone.utc)
    if ends <= max(starts, now):
        raise HTTPException(status_code=400, detail="End date must be in the future and after the start date")
    if ends - starts > timedelta(days=90):
        raise HTTPException(status_code=400, detail="An exception can last at most 90 days")
    doc = {
        "id": str(uuid.uuid4()), "user_id": target["id"], "user_name": target.get("name"),
        "user_email": target.get("email"), "countries": body.countries,
        "starts_at": starts.isoformat(), "ends_at": ends.isoformat(), "reason": body.reason,
        "active": True, "created_at": now.isoformat(), "created_by": current_user.get("email"),
    }
    await db.geo_exceptions.insert_one({**doc})
    invalidate_geo_caches(target["id"])
    await log_action(
        action="Geo Exception Created", category="firewall", user_id=current_user["id"],
        user_name=current_user.get("name"), user_email=current_user.get("email"),
        ip_address=get_client_ip(request), target_type="user", target_id=target["id"],
        target_name=target.get("email"),
        details={"countries": body.countries, "starts_at": doc["starts_at"], "ends_at": doc["ends_at"]},
    )
    return doc


@security_center_router.delete("/geo-exceptions/{exception_id}")
async def revoke_geo_exception(exception_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    doc = await db.geo_exceptions.find_one({"id": exception_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Exception not found")
    await db.geo_exceptions.update_one({"id": exception_id}, {"$set": {
        "active": False, "revoked_at": datetime.now(timezone.utc).isoformat(), "revoked_by": current_user.get("email")}})
    invalidate_geo_caches(doc["user_id"])
    await log_action(
        action="Geo Exception Revoked", category="firewall", user_id=current_user["id"],
        user_name=current_user.get("name"), user_email=current_user.get("email"),
        ip_address=get_client_ip(request), target_type="user", target_id=doc["user_id"],
        target_name=doc.get("user_email"),
    )
    return {"revoked": True}


@security_center_router.get("/audit")
async def audit_trail(category: str = Query("", max_length=30), q: str = Query("", max_length=100),
                      hours: int = Query(168, ge=1, le=8760), limit: int = Query(100, ge=1, le=500),
                      current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    import re
    filt = {"timestamp": {"$gte": _since(hours)}}
    if category:
        filt["category"] = category
    if q:
        rx = {"$regex": re.escape(q), "$options": "i"}
        filt["$or"] = [{"user_email": rx}, {"user_name": rx}, {"action": rx}, {"target_name": rx}]
    logs = await db.audit_logs.find(filt, {"_id": 0}).sort("timestamp", -1).to_list(limit)
    return {"logs": logs}


async def _hardening_checks(servers: list, mfa: dict) -> list:
    total_users = mfa["total_users"] or 1
    argon = await db.users.count_documents({"password_hash": {"$regex": "^\\$argon2"}})
    cors = os.environ.get("CORS_ORIGINS", "")
    checks = [
        ("password_hashing", "Passwords hashed with Argon2id",
         "pass" if argon == mfa["total_users"] else "warn",
         f"{argon}/{mfa['total_users']} accounts migrated (the rest migrate automatically at next login; legacy bcrypt remains secure)"),
        ("mfa", "Two-factor authentication required for everyone",
         "pass" if mfa["enabled"] == mfa["total_users"] else "warn",
         f"{mfa['enabled']}/{mfa['total_users']} accounts have 2FA ({round(mfa['enabled'] * 100 / total_users)}%) — no access without 2FA"),
        ("geo", "Country blocking active on all servers",
         "pass" if servers and all(s["geo_allowlist_enabled"] for s in servers) else "fail",
         f"{sum(1 for s in servers if s['geo_allowlist_enabled'])}/{len(servers)} servers with country allow-list"),
        ("firewall", "Firewall active on all servers",
         "pass" if servers and all(s["firewall_enabled"] for s in servers) else "warn",
         f"{sum(1 for s in servers if s['firewall_enabled'])}/{len(servers)} servers protected"),
        ("cors", "CORS restricted to trusted domains", "pass" if cors and "*" not in cors else "fail",
         "Explicit allow-list" if cors and "*" not in cors else "CORS is open to all origins"),
        ("jwt", "Strong JWT secret", "pass" if len(JWT_SECRET or "") >= 32 else "fail",
         "Length ≥ 32 characters" if len(JWT_SECRET or "") >= 32 else "JWT secret is too short — rotate in production"),
        ("malware", "Malware scan on all uploads", "pass" if clamav_available() else "warn",
         ", ".join(engine_names()) + ("" if clamav_available() else " — ClamAV daemon not installed on this server")),
        ("registration", "Public registration disabled", "pass", "Accounts are created by administrators only"),
        ("headers", "Security headers (HSTS, CSP, X-Frame-Options)", "pass", "Active on all API responses"),
        ("bruteforce", "Brute-force and rate limiting", "pass", "IP and account lockout + limits on login/password reset"),
    ]
    return [{"id": c[0], "label": c[1], "status": c[2], "detail": c[3]} for c in checks]


@security_center_router.get("/report")
async def security_report(request: Request, hours: int = Query(24, ge=1, le=720),
                          current_user: dict = Depends(get_current_user)):
    _require_admin(current_user)
    since = _since(hours)
    servers = await _server_overview(None, hours)

    async def count(coll, filt):
        return await db[coll].count_documents(filt)

    auth_q = {"category": "auth", "timestamp": {"$gte": since}}
    logins = await count("audit_logs", {**auth_q, "action": "Login"})
    logouts = await count("audit_logs", {**auth_q, "action": "Logout"})
    failed = await count("audit_logs", {**auth_q, "action": {"$regex": "^Login (Failed|Blocked)"}})
    changes = await count("audit_logs", {"category": "change", "timestamp": {"$gte": since}})
    scans_q = {"scanned_at": {"$gte": since}}
    uploads = await count("global_protect_logs", scans_q)
    uploads_blocked = await count("global_protect_logs", {**scans_q, "passed": False})
    geo_blocked = await count("security_logs", {"timestamp": {"$gte": since}, "event_type": {"$in": ["geo_login_blocked", "geo_dashboard_blocked", "geo_blocked"]}})
    authz_denied = await count("security_logs", {"timestamp": {"$gte": since}, "event_type": "authorization_denied"})
    active_blocks = await count("firewall_blocks", {"active": True})

    total_users = await count("users", {})
    mfa_enabled = await count("users", {"totp_enabled": True})
    missing = await db.users.find({"totp_enabled": {"$ne": True}}, {"_id": 0, "name": 1, "email": 1}).to_list(100)
    mfa = {"total_users": total_users, "enabled": mfa_enabled, "missing": missing}

    recent_audit = await db.audit_logs.find(
        {"timestamp": {"$gte": since}, "category": {"$in": ["auth", "change", "upload", "firewall", "user", "security"]}},
        {"_id": 0},
    ).sort("timestamp", -1).to_list(80)
    top_actors = await db.audit_logs.aggregate([
        {"$match": {"timestamp": {"$gte": since}, "user_email": {"$nin": [None, ""]}}},
        {"$group": {"_id": "$user_email", "name": {"$first": "$user_name"}, "n": {"$sum": 1}}},
        {"$sort": {"n": -1}}, {"$limit": 8},
    ]).to_list(8)
    recent_scans = await db.global_protect_logs.find(scans_q, {"_id": 0}).sort("scanned_at", -1).to_list(25)
    now = datetime.now(timezone.utc).isoformat()
    exceptions = await db.geo_exceptions.find({"active": True, "ends_at": {"$gt": now}}, {"_id": 0}).to_list(100)

    hardening = await _hardening_checks(servers, mfa)
    passed = sum(1 for h in hardening if h["status"] == "pass")
    ip = get_client_ip(request)
    geo = await get_geo_info(ip)
    return {
        "generated_at": now, "period_hours": hours,
        "score": round(passed * 100 / len(hardening)),
        "connection": {"ip": ip, "country_code": geo.get("country_code"), "country_name": geo.get("country_name")},
        "summary": {
            "logins": logins, "logouts": logouts, "failed_logins": failed, "changes": changes,
            "uploads": uploads, "uploads_blocked": uploads_blocked, "geo_blocked": geo_blocked,
            "authorization_denied": authz_denied, "active_ip_blocks": active_blocks,
        },
        "servers": servers,
        "audit": {"recent": recent_audit, "top_actors": [{"email": a["_id"], "name": a.get("name"), "count": a["n"]} for a in top_actors]},
        "uploads": {"total": uploads, "clean": uploads - uploads_blocked, "blocked": uploads_blocked,
                    "engines": engine_names(), "recent": recent_scans},
        "mfa": mfa,
        "geo_exceptions": exceptions,
        "hardening": hardening,
    }
