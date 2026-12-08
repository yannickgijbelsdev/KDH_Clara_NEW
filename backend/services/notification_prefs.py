"""Per-user email preferences.

Stored on the user as `preferences.email_notifications`:

    {"mode": "instant" | "daily" | "off",
     "categories": {"content": true, "security": false, ...},
     "personal": {"approvals": true, "tickets": true, "tasks": true}}

As long as a user hasn't saved anything, the role settings of the site decide
(the behaviour Clara always had). Once saved, the user's own choice wins.
"""
from typing import Iterable, Optional

from database import db

PERSONAL = {
    "approvals": {"name": "Approvals", "description": "Articles waiting for your approval, and decisions on yours"},
    "tickets": {"name": "Support tickets", "description": "Replies and status changes on your tickets"},
    "tasks": {"name": "Task boards", "description": "Tasks you follow moving to another column"},
    "away": {"name": "While you're away", "description": "One email with your unread notifications when you're signed out"},
}

# Activity everybody on a site may follow; the rest is for admins only.
OPEN_CATEGORIES = {"content", "shows", "wordpress"}


def prefs_of(user: dict) -> Optional[dict]:
    prefs = (user.get("preferences") or {}).get("email_notifications")
    return prefs if isinstance(prefs, dict) and prefs.get("mode") else None


async def is_admin_somewhere(user: dict) -> bool:
    if user.get("is_network_admin") or user.get("is_system_admin") or user.get("role") == "admin":
        return True
    return bool(await db.main_site_users.find_one({"user_id": user["id"], "role": "admin"}, {"_id": 1}))


async def allowed_categories(user: dict, all_categories: Iterable[str]) -> set:
    cats = set(all_categories)
    return cats if await is_admin_somewhere(user) else cats & OPEN_CATEGORIES


async def personal_allowed(email: str, kind: str) -> bool:
    """Transactional mails (approvals, tickets, tasks): skip only when the user turned them off."""
    if not email:
        return False
    user = await db.users.find_one({"email": email}, {"_id": 0, "preferences": 1})
    prefs = prefs_of(user or {})
    if not prefs:
        return True
    return (prefs.get("personal") or {}).get(kind, True) is not False


async def users_with_prefs(mode: str) -> list:
    return await db.users.find(
        {"preferences.email_notifications.mode": mode, "is_blocked": {"$ne": True}},
        {"_id": 0, "id": 1, "email": 1, "name": 1, "role": 1, "is_network_admin": 1,
         "is_system_admin": 1, "preferences": 1},
    ).to_list(2000)


async def user_site_ids(user: dict) -> Optional[set]:
    """None means every site (network admins)."""
    if user.get("is_network_admin") or user.get("is_system_admin"):
        return None
    rows = await db.main_site_users.find({"user_id": user["id"]}, {"_id": 0, "main_site_id": 1}).to_list(500)
    return {r["main_site_id"] for r in rows}


async def wants_event(user: dict, category: str, main_site_id: str, mode: str, all_categories: Iterable[str]) -> bool:
    prefs = prefs_of(user)
    if not prefs or prefs.get("mode") != mode:
        return False
    if not (prefs.get("categories") or {}).get(category):
        return False
    if category not in await allowed_categories(user, all_categories):
        return False
    sites = await user_site_ids(user)
    return sites is None or not main_site_id or main_site_id in sites
