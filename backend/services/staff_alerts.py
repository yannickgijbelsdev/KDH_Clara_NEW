"""Notifications for Koodh Support Staff: site backups and critical sign-in attempts.

They go to staff who are in the support queue with Clara notifications on
(the same people who get new tickets). Anyone not online gets them bundled
in their inbox, so they're waiting after signing in.
"""
import logging

from database import db
from services.inbox import notify
from services.support_queue import queue_staff

logger = logging.getLogger(__name__)

BACKUPS_LINK = "/backups"
SECURITY_LINK = "/network?section=security"


async def _staff_ids() -> list:
    return [u["id"] for u in await queue_staff("in_app")]


async def _send(kind, title, body, link, severity, group=None):
    try:
        ids = await _staff_ids()
        if ids:
            await notify(ids, kind, title, body, link=link, severity=severity, group=group)
    except Exception as e:  # alerts never break a backup or a sign-in
        logger.warning("Staff alert failed: %s", e)


async def _once(key: str, hours: int = 1) -> bool:
    """True the first time a key is seen within `hours`, so repeated scans don't repeat alerts."""
    from datetime import datetime, timedelta, timezone
    now = datetime.now(timezone.utc)
    hit = await db.staff_alert_log.find_one({"key": key, "at": {"$gte": (now - timedelta(hours=hours)).isoformat()}})
    if hit:
        return False
    await db.staff_alert_log.update_one({"key": key}, {"$set": {"key": key, "at": now.isoformat()}}, upsert=True)
    return True


def _size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024 or unit == "GB":
            return f"{n:.0f} {unit}" if unit == "B" else f"{n:.1f} {unit}"
        n /= 1024


async def backup_finished(meta: dict, by_name: str = ""):
    """One backup (manual or before a restore)."""
    site = meta.get("main_site_name") or "a site"
    what = "Safety backup before restore" if meta.get("type") == "pre-restore" else "Backup"
    if meta.get("status") == "completed":
        body = f"{meta.get('document_count', 0)} items · {_size(meta.get('size_bytes') or 0)}"
        if by_name:
            body += f" · by {by_name}"
        await _send("backup", f"{what} of {site} done", body, BACKUPS_LINK, "success")
    else:
        await _send("backup", f"{what} of {site} failed", (meta.get("error_message") or "")[:300], BACKUPS_LINK, "error")


async def daily_backups_finished(results: list):
    """The nightly run: one notification for all sites."""
    if not results:
        return
    failed = [r["site"] for r in results if r.get("status") != "completed"]
    total = len(results)
    if failed:
        await _send("backup", f"Daily backups: {len(failed)} of {total} sites failed",
                    "Failed: " + ", ".join(failed[:12]) + ("…" if len(failed) > 12 else ""),
                    BACKUPS_LINK, "error", group="backup:daily")
    else:
        await _send("backup", f"Daily backups done for all {total} sites", "", BACKUPS_LINK, "success", group="backup:daily")


# A lock starts at 5 failed attempts; tell staff then, at 8, and every 10 after that.
def _worth_telling(count: int) -> bool:
    return count in (5, 8) or (count > 8 and count % 10 == 0)


async def sign_in_locked(identifier: str, ip: str, failure_count: int, lock_seconds: int, reason: str):
    """An account got locked after repeated failed sign-ins."""
    if not _worth_telling(failure_count):
        return
    email = identifier.split(":", 1)[-1]
    user = await db.users.find_one({"email": email}, {"_id": 0, "name": 1, "is_network_admin": 1, "is_system_admin": 1})
    who = f"{user.get('name')} ({email})" if user else f"{email} (no such account)"
    mins = max(1, lock_seconds // 60)
    if reason == "invalid_2fa":
        title = f"Wrong 2FA codes for {who} — the password was right"
        severity = "error"
    else:
        title = f"{failure_count} failed sign-ins for {who}"
        severity = "error" if user and (user.get("is_network_admin") or user.get("is_system_admin")) else "warning"
    await _send("security", title, f"From {ip or 'unknown IP'} · account locked for {mins} min",
                SECURITY_LINK, severity, group=f"security:{email}")


async def ip_blocked(ip: str, reason: str):
    if not await _once(f"ip:{ip}"):
        return
    await _send("security", f"IP {ip} blocked", reason[:300], SECURITY_LINK, "warning", group=f"security:ip:{ip}")


async def suspicious_activity(description: str, key: str = ""):
    if not await _once(key or description):
        return
    await _send("security", "Suspicious sign-in activity", description[:300], SECURITY_LINK, "error")
