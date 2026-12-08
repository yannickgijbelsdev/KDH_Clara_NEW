"""Audit logging service for tracking all user actions."""
from datetime import datetime, timezone
from typing import Optional
import uuid
import asyncio
import ipaddress
import logging

from database import db

logger = logging.getLogger(__name__)

# Map audit categories to notification categories
AUDIT_TO_NOTIFICATION_CATEGORY = {
    "auth": "security",
    "user": "users",
    "show": "shows",
    "rundown": "shows",
    "content": "content",
    "media": "content",
    "team": "users",
    "settings": "shows",
    "wordpress": "wordpress",
    "firewall": "firewall",
    "system": "system",
}


async def _trigger_notification_from_audit(log_entry: dict):
    """Fire-and-forget notification trigger from audit log entry."""
    try:
        from routers.notifications import trigger_notification

        category = log_entry.get("category", "")
        action = log_entry.get("action", "")

        # Skip noisy events
        SKIP_ACTIONS = {"Login", "Logout", "Page view", "View"}
        if action in SKIP_ACTIONS:
            return

        notif_category = AUDIT_TO_NOTIFICATION_CATEGORY.get(category)
        if not notif_category:
            return

        details_dict = log_entry.get("details", {})
        target_name = log_entry.get("target_name", "")

        details_str = details_dict.get("description", "") if isinstance(details_dict, dict) else str(details_dict)
        if not details_str and target_name:
            details_str = f"{action}: {target_name}"
        if not details_str:
            details_str = action

        await trigger_notification(
            category=notif_category,
            event_type=action,
            details=details_str,
            main_site_id=log_entry.get("main_site_id", ""),
            actor_name=log_entry.get("user_name", ""),
            actor_email=log_entry.get("user_email", ""),
        )
    except Exception as e:
        logger.debug(f"Notification trigger skipped: {e}")


async def log_action(
    action: str,
    category: str,
    user_id: Optional[str] = None,
    user_name: Optional[str] = None,
    user_email: Optional[str] = None,
    team_id: Optional[str] = None,
    main_site_id: Optional[str] = None,
    ip_address: Optional[str] = None,
    details: Optional[dict] = None,
    target_type: Optional[str] = None,
    target_id: Optional[str] = None,
    target_name: Optional[str] = None
):
    """
    Log an action to the audit log and trigger notifications.
    
    Categories:
    - auth: Login, logout, password changes
    - user: User management (create, update, delete)
    - show: Show management (create, update, delete)
    - rundown: Rundown item changes
    - content: Content library changes
    - media: Media library changes
    - team: Team settings changes
    - settings: Show titles, studios management
    """
    log_entry = {
        "id": str(uuid.uuid4()),
        "timestamp": datetime.now(timezone.utc).isoformat(),
        "action": action,
        "category": category,
        "user_id": user_id,
        "user_name": user_name,
        "user_email": user_email,
        "team_id": team_id,
        "main_site_id": main_site_id,
        "ip_address": ip_address,
        "details": details or {},
        "target_type": target_type,
        "target_id": target_id,
        "target_name": target_name
    }
    
    await db.audit_logs.insert_one(log_entry)

    # Trigger notification in background (non-blocking)
    asyncio.create_task(_trigger_notification_from_audit(log_entry))

    # Strip the Mongo-injected `_id` so callers never accidentally serialize
    # a raw ObjectId in API responses.
    log_entry.pop("_id", None)
    return log_entry


_CLOUDFLARE_NETS = [ipaddress.ip_network(n) for n in (
    "173.245.48.0/20", "103.21.244.0/22", "103.22.200.0/22", "103.31.4.0/22",
    "141.101.64.0/18", "108.162.192.0/18", "190.93.240.0/20", "188.114.96.0/20",
    "197.234.240.0/22", "198.41.128.0/17", "162.158.0.0/15", "104.16.0.0/13",
    "104.24.0.0/14", "172.64.0.0/13", "131.0.72.0/22",
    "2400:cb00::/32", "2606:4700::/32", "2803:f800::/32", "2405:b500::/32",
    "2405:8100::/32", "2a06:98c0::/29", "2c0f:f248::/32",
)]


def _parse_ip(value: str):
    try:
        return ipaddress.ip_address(value.strip())
    except ValueError:
        return None


_GCP_LB_NETS = [ipaddress.ip_network(n) for n in ("35.191.0.0/16", "130.211.0.0/22")]


def _is_trusted_proxy(ip, is_last_hop: bool, via: str) -> bool:
    if not ip.is_global:
        return True
    if any(ip in n for n in _CLOUDFLARE_NETS + _GCP_LB_NETS if n.version == ip.version):
        return True
    # Google's ingress load balancer appends its own address as the final hop
    return is_last_hop and "google" in via


def get_client_ip(request) -> str:
    """Real client IP: the right-most X-Forwarded-For hop that is not one of our own proxies.

    Left-most entries are client controlled and therefore never trusted.
    """
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        via = (request.headers.get("via") or "").lower()
        hops = [h.strip() for h in forwarded.split(",") if h.strip()]
        for idx in range(len(hops) - 1, -1, -1):
            ip = _parse_ip(hops[idx])
            if ip is None:
                continue
            if not _is_trusted_proxy(ip, idx == len(hops) - 1, via):
                return hops[idx]
        if hops:
            return hops[0]

    real_ip = request.headers.get("x-real-ip")
    if real_ip and _parse_ip(real_ip):
        return real_ip
    
    # Fallback to direct connection
    if request.client:
        return request.client.host
    
    return "unknown"
