"""ZeroTier network monitoring integration."""
import httpx
from datetime import datetime, timezone
from typing import Optional
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from database import db
from services.auth import get_current_user
from services.zerotier_alerts import _send_daily_summary, get_rules, DEFAULT_RULES

zerotier_router = APIRouter(prefix="/zerotier", tags=["zerotier"])

ZT_API_BASE = "https://api.zerotier.com/api/v1"


# ============== Models ==============

class ZeroTierConfigUpdate(BaseModel):
    api_token: Optional[str] = None
    network_id: Optional[str] = None


class MemberCategoryUpdate(BaseModel):
    category: str  # "client" or "server"


class MemberIpUpdate(BaseModel):
    ip_assignments: list  # ["10.147.17.50"]


# ============== Helpers ==============

async def get_zt_config(main_site_id: str) -> dict:
    """Get ZeroTier config for a main site."""
    config = await db.zerotier_config.find_one(
        {"main_site_id": main_site_id}, {"_id": 0}
    )
    if not config:
        return {"main_site_id": main_site_id, "api_token": "", "network_id": ""}
    return config


async def zt_request(method: str, path: str, api_token: str, json_data=None):
    """Make an authenticated request to ZeroTier Central API."""
    headers = {"Authorization": f"token {api_token}"}
    async with httpx.AsyncClient(timeout=15) as client:
        resp = await client.request(method, f"{ZT_API_BASE}{path}", headers=headers, json=json_data)
    if resp.status_code == 401:
        raise HTTPException(401, "Invalid ZeroTier API token")
    if resp.status_code == 404:
        raise HTTPException(404, "ZeroTier network or member not found")
    if resp.status_code == 429:
        raise HTTPException(429, "ZeroTier rate limit exceeded")
    if resp.status_code >= 400:
        raise HTTPException(resp.status_code, f"ZeroTier API error: {resp.text}")
    return resp.json()


async def require_site_access(main_site_id: str, current_user: dict):
    """Check user has access to this technical main site."""
    if current_user.get("is_network_admin"):
        return
    site_user = await db.main_site_users.find_one({
        "main_site_id": main_site_id, "user_id": current_user["id"]
    })
    if not site_user:
        raise HTTPException(403, "No access to this site")


# ============== Config Endpoints ==============

@zerotier_router.get("/{main_site_id}/config")
async def get_config(main_site_id: str, current_user: dict = Depends(get_current_user)):
    """Get ZeroTier configuration for a main site."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    # Mask the token for security
    safe = {**config}
    if safe.get("api_token"):
        token = safe["api_token"]
        safe["api_token_masked"] = f"{token[:4]}...{token[-4:]}" if len(token) > 8 else "****"
    else:
        safe["api_token_masked"] = ""
    safe.pop("api_token", None)
    return safe


@zerotier_router.put("/{main_site_id}/config")
async def update_config(
    main_site_id: str,
    config_data: ZeroTierConfigUpdate,
    current_user: dict = Depends(get_current_user),
):
    """Update ZeroTier configuration (API token and/or network ID)."""
    await require_site_access(main_site_id, current_user)

    update = {"updated_at": datetime.now(timezone.utc).isoformat()}
    if config_data.api_token is not None:
        update["api_token"] = config_data.api_token
    if config_data.network_id is not None:
        update["network_id"] = config_data.network_id

    await db.zerotier_config.update_one(
        {"main_site_id": main_site_id},
        {"$set": update, "$setOnInsert": {"main_site_id": main_site_id, "created_at": datetime.now(timezone.utc).isoformat()}},
        upsert=True,
    )
    return {"status": "ok", "message": "Configuration updated"}


# ============== Network Endpoints ==============

@zerotier_router.get("/{main_site_id}/network")
async def get_network_info(main_site_id: str, current_user: dict = Depends(get_current_user)):
    """Get ZeroTier network details."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured. Set API token and Network ID first.")

    data = await zt_request("GET", f"/network/{config['network_id']}", config["api_token"])
    return {
        "id": data.get("id"),
        "name": data.get("config", {}).get("name", ""),
        "description": data.get("description", ""),
        "private": data.get("config", {}).get("private", True),
        "member_count": data.get("totalMemberCount", 0),
        "online_count": data.get("onlineMemberCount", 0),
        "created_at": data.get("config", {}).get("creationTime"),
        "routes": data.get("config", {}).get("routes", []),
        "ip_assignment_pools": data.get("config", {}).get("ipAssignmentPools", []),
    }


# ============== Members Endpoints ==============

@zerotier_router.get("/{main_site_id}/members")
async def list_members(main_site_id: str, current_user: dict = Depends(get_current_user)):
    """List all ZeroTier network members with status and category."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured. Set API token and Network ID first.")

    members_raw = await zt_request("GET", f"/network/{config['network_id']}/member", config["api_token"])

    # Fetch categories from our DB
    categories_cursor = db.zerotier_member_meta.find(
        {"main_site_id": main_site_id}, {"_id": 0, "member_id": 1, "category": 1}
    )
    categories_map = {doc["member_id"]: doc.get("category", "client") async for doc in categories_cursor}

    now_ts = datetime.now(timezone.utc).timestamp() * 1000  # ZT uses milliseconds

    members = []
    for m in members_raw:
        last_seen = m.get("lastSeen", 0) or 0
        # Online if seen in last 5 minutes
        is_online = (now_ts - last_seen) < 300_000 if last_seen > 0 else False

        member_config = m.get("config", {})
        node_id = m.get("nodeId") or m.get("id", "")
        members.append({
            "id": node_id,
            "name": m.get("name") or m.get("description") or "",
            "description": m.get("description", ""),
            "online": is_online,
            "last_seen": last_seen,
            "ip_assignments": member_config.get("ipAssignments", []),
            "physical_address": m.get("physicalAddress", ""),
            "client_version": m.get("clientVersion", ""),
            "authorized": member_config.get("authorized", False),
            "active_bridge": member_config.get("activeBridge", False),
            "hidden": m.get("hidden", False),
            "category": categories_map.get(node_id, "client"),
            # Seen by ZeroTier in the last 5 minutes means it reached the internet;
            # physicalAddress is the public IP it came from.
            "internet": is_online,
            "public_ip": (m.get("physicalAddress") or "").split("/")[0],
        })

    # Sort: online first, then by name
    members.sort(key=lambda x: (not x["online"], x["name"].lower()))

    # Uptime over the last 24 hours from the 5-minute samples
    since = datetime.fromtimestamp(now_ts / 1000 - 86400, tz=timezone.utc).isoformat()
    samples = await db.zerotier_samples.find({"main_site_id": main_site_id, "t": {"$gte": since}}, {"_id": 0, "online_ids": 1}).to_list(400)
    if samples:
        for m in members:
            m["uptime_24h"] = round(100 * sum(1 for x in samples if m["id"] in (x.get("online_ids") or [])) / len(samples), 1)

    online_count = sum(1 for m in members if m["online"])
    return {
        "members": members,
        "total": len(members),
        "online": online_count,
        "offline": len(members) - online_count,
    }


@zerotier_router.get("/{main_site_id}/member/{member_id}")
async def get_member(main_site_id: str, member_id: str, current_user: dict = Depends(get_current_user)):
    """Get detailed info for a specific member."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured.")

    data = await zt_request("GET", f"/network/{config['network_id']}/member/{member_id}", config["api_token"])
    member_config = data.get("config", {})

    now_ts = datetime.now(timezone.utc).timestamp() * 1000
    last_seen = data.get("lastSeen", 0) or 0
    is_online = (now_ts - last_seen) < 300_000 if last_seen > 0 else False

    return {
        "id": data.get("nodeId") or data.get("id", ""),
        "name": data.get("name", ""),
        "description": data.get("description", ""),
        "online": is_online,
        "last_seen": last_seen,
        "ip_assignments": member_config.get("ipAssignments", []),
        "physical_address": data.get("physicalAddress", ""),
        "client_version": data.get("clientVersion", ""),
        "authorized": member_config.get("authorized", False),
        "active_bridge": member_config.get("activeBridge", False),
        "hidden": data.get("hidden", False),
        "protocol_version": data.get("protocolVersion"),
        "supports_rules_engine": data.get("supportsRulesEngine", False),
    }


@zerotier_router.post("/{main_site_id}/member/{member_id}/authorize")
async def authorize_member(main_site_id: str, member_id: str, current_user: dict = Depends(get_current_user)):
    """Authorize a member on the network."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured.")

    await zt_request(
        "POST",
        f"/network/{config['network_id']}/member/{member_id}",
        config["api_token"],
        json_data={"config": {"authorized": True}},
    )
    return {"status": "ok", "message": f"Member {member_id} authorized"}


@zerotier_router.post("/{main_site_id}/member/{member_id}/deauthorize")
async def deauthorize_member(main_site_id: str, member_id: str, current_user: dict = Depends(get_current_user)):
    """Deauthorize a member from the network."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured.")

    await zt_request(
        "POST",
        f"/network/{config['network_id']}/member/{member_id}",
        config["api_token"],
        json_data={"config": {"authorized": False}},
    )
    return {"status": "ok", "message": f"Member {member_id} deauthorized"}


@zerotier_router.delete("/{main_site_id}/member/{member_id}")
async def delete_member(main_site_id: str, member_id: str, current_user: dict = Depends(get_current_user)):
    """Delete a member from the ZeroTier network."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured.")

    await zt_request(
        "DELETE",
        f"/network/{config['network_id']}/member/{member_id}",
        config["api_token"],
    )

    # Clean up alert settings and member meta for this member
    await db.zerotier_alerts.delete_one({"main_site_id": main_site_id, "member_id": member_id})
    await db.zerotier_member_meta.delete_one({"main_site_id": main_site_id, "member_id": member_id})

    return {"status": "ok", "message": f"Member {member_id} deleted from network"}


@zerotier_router.put("/{main_site_id}/member/{member_id}/name")
async def update_member_name(
    main_site_id: str,
    member_id: str,
    data: dict,
    current_user: dict = Depends(get_current_user),
):
    """Update a member's name/description."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured.")

    name = data.get("name", "").strip()
    await zt_request(
        "POST",
        f"/network/{config['network_id']}/member/{member_id}",
        config["api_token"],
        json_data={"name": name, "description": name},
    )
    return {"status": "ok", "message": f"Member renamed to '{name}'"}


# ============== Category & IP Endpoints ==============

@zerotier_router.put("/{main_site_id}/member/{member_id}/category")
async def update_member_category(
    main_site_id: str,
    member_id: str,
    data: MemberCategoryUpdate,
    current_user: dict = Depends(get_current_user),
):
    """Set the category (client/server) for a ZeroTier member."""
    await require_site_access(main_site_id, current_user)
    if data.category not in ("client", "server"):
        raise HTTPException(400, "Category must be 'client' or 'server'")

    await db.zerotier_member_meta.update_one(
        {"main_site_id": main_site_id, "member_id": member_id},
        {"$set": {
            "main_site_id": main_site_id,
            "member_id": member_id,
            "category": data.category,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": current_user.get("email", ""),
        }},
        upsert=True,
    )
    return {"status": "ok", "message": f"Category set to '{data.category}'"}


@zerotier_router.put("/{main_site_id}/member/{member_id}/ip")
async def update_member_ip(
    main_site_id: str,
    member_id: str,
    data: MemberIpUpdate,
    current_user: dict = Depends(get_current_user),
):
    """Update IP assignments for a ZeroTier member. This may make the device unreachable."""
    await require_site_access(main_site_id, current_user)
    config = await get_zt_config(main_site_id)
    if not config.get("api_token") or not config.get("network_id"):
        raise HTTPException(400, "ZeroTier not configured.")

    await zt_request(
        "POST",
        f"/network/{config['network_id']}/member/{member_id}",
        config["api_token"],
        json_data={"config": {"ipAssignments": data.ip_assignments}},
    )
    return {"status": "ok", "message": f"IP assignments updated to {data.ip_assignments}"}


# ============== Alert Settings Endpoints ==============

class AlertSettingsUpdate(BaseModel):
    enabled: bool = True
    recipients: list = []  # [{ user_id, email, name }]


@zerotier_router.get("/{main_site_id}/alert-settings")
async def get_all_alert_settings(main_site_id: str, current_user: dict = Depends(get_current_user)):
    """Get all ZeroTier alert settings for a site."""
    await require_site_access(main_site_id, current_user)
    settings = await db.zerotier_alerts.find(
        {"main_site_id": main_site_id}, {"_id": 0}
    ).to_list(500)
    return {"settings": settings}


@zerotier_router.get("/{main_site_id}/member/{member_id}/alert")
async def get_member_alert(main_site_id: str, member_id: str, current_user: dict = Depends(get_current_user)):
    """Get alert settings for a specific member."""
    await require_site_access(main_site_id, current_user)
    doc = await db.zerotier_alerts.find_one(
        {"main_site_id": main_site_id, "member_id": member_id}, {"_id": 0}
    )
    return doc or {"main_site_id": main_site_id, "member_id": member_id, "enabled": False, "recipients": []}


@zerotier_router.put("/{main_site_id}/member/{member_id}/alert")
async def update_member_alert(
    main_site_id: str,
    member_id: str,
    data: AlertSettingsUpdate,
    current_user: dict = Depends(get_current_user),
):
    """Update alert settings for a specific ZeroTier member."""
    await require_site_access(main_site_id, current_user)

    await db.zerotier_alerts.update_one(
        {"main_site_id": main_site_id, "member_id": member_id},
        {"$set": {
            "main_site_id": main_site_id,
            "member_id": member_id,
            "enabled": data.enabled,
            "recipients": data.recipients,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": current_user.get("email", ""),
        }},
        upsert=True,
    )
    return {"status": "ok", "message": f"Alert settings updated for {member_id}"}


@zerotier_router.get("/{main_site_id}/alert-history")
async def get_alert_history(
    main_site_id: str,
    member_id: str = None,
    limit: int = 100,
    current_user: dict = Depends(get_current_user),
):
    """Get ZeroTier alert history for a site, optionally filtered by member."""
    await require_site_access(main_site_id, current_user)

    query = {"main_site_id": main_site_id}
    if member_id:
        query["member_id"] = member_id

    events = await db.zerotier_alert_history.find(
        query, {"_id": 0}
    ).sort("timestamp", -1).limit(limit).to_list(limit)

    # Calculate uptime stats per monitored member
    alert_settings = await db.zerotier_alerts.find(
        {"main_site_id": main_site_id, "enabled": True}, {"_id": 0}
    ).to_list(500)

    stats = []
    for a in alert_settings:
        mid = a["member_id"]
        member_events = [e for e in events if e["member_id"] == mid]
        offline_count = sum(1 for e in member_events if e["new_status"] == "offline")
        online_count = sum(1 for e in member_events if e["new_status"] == "online")
        stats.append({
            "member_id": mid,
            "last_known_status": a.get("last_known_status", "unknown"),
            "last_checked": a.get("last_checked"),
            "offline_events": offline_count,
            "recovery_events": online_count,
            "recipients_count": len(a.get("recipients", [])),
        })

    return {"events": events, "stats": stats}



class RulesUpdate(BaseModel):
    alert_after_minutes: Optional[int] = None
    remind_after_minutes: Optional[int] = None
    notify_email: Optional[bool] = None
    notify_in_clara: Optional[bool] = None
    notify_recovery: Optional[bool] = None
    auto_deauthorize_days: Optional[int] = None


@zerotier_router.get("/{main_site_id}/rules")
async def read_rules(main_site_id: str, current_user: dict = Depends(get_current_user)):
    """What happens when a monitored device goes offline."""
    await require_site_access(main_site_id, current_user)
    return await get_rules(db, main_site_id)


@zerotier_router.put("/{main_site_id}/rules")
async def update_rules(main_site_id: str, data: RulesUpdate, current_user: dict = Depends(get_current_user)):
    await require_site_access(main_site_id, current_user)
    upd = {k: v for k, v in data.model_dump().items() if v is not None and k in DEFAULT_RULES}
    limits = {"alert_after_minutes": (1, 1440), "remind_after_minutes": (0, 10080), "auto_deauthorize_days": (0, 365)}
    for k, (lo, hi) in limits.items():
        if k in upd:
            upd[k] = max(lo, min(hi, int(upd[k])))
    upd.update(main_site_id=main_site_id, updated_at=datetime.now(timezone.utc).isoformat(), updated_by=current_user.get("email", ""))
    await db.zerotier_rules.update_one({"main_site_id": main_site_id}, {"$set": upd}, upsert=True)
    return await get_rules(db, main_site_id)


@zerotier_router.get("/{main_site_id}/history")
async def online_history(main_site_id: str, hours: int = 24, current_user: dict = Depends(get_current_user)):
    """Online device counts over time (a sample every 5 minutes, kept 14 days)."""
    await require_site_access(main_site_id, current_user)
    hours = max(1, min(336, hours))
    since = datetime.fromtimestamp(datetime.now(timezone.utc).timestamp() - hours * 3600, tz=timezone.utc).isoformat()
    rows = await db.zerotier_samples.find({"main_site_id": main_site_id, "t": {"$gte": since}},
                                          {"_id": 0, "t": 1, "online": 1, "total": 1}).sort("t", 1).to_list(5000)
    # Long ranges: average into at most ~300 points so the chart stays light.
    step = max(1, len(rows) // 300)
    points = []
    for i in range(0, len(rows), step):
        chunk = rows[i:i + step]
        points.append({"t": chunk[-1]["t"], "online": round(sum(r["online"] for r in chunk) / len(chunk), 1),
                       "total": max(r["total"] for r in chunk)})
    return {"points": points, "hours": hours}


@zerotier_router.post("/{main_site_id}/send-daily-summary")
async def trigger_daily_summary(main_site_id: str, current_user: dict = Depends(get_current_user)):
    """Manually trigger the ZeroTier daily summary email for a specific site."""
    await require_site_access(main_site_id, current_user)
    import asyncio
    asyncio.create_task(_send_daily_summary(db, main_site_id=main_site_id))
    return {"status": "ok", "message": "Daily summary is being sent"}
