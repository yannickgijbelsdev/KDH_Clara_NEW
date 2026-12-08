"""Who picks up support tickets.

Koodh Support Staff are network admins flagged `is_support_staff`. Each of
them can sign in or out of the queue and choose how they hear about tickets:
`support_queue = {"signed_in": bool, "email": bool, "in_app": bool}`.

As long as nobody is marked as staff, every network admin keeps getting
everything — the way Clara worked before.
"""
from database import db

DEFAULT_QUEUE = {"signed_in": True, "email": True, "in_app": True, "on_duty": False}


def queue_settings(user: dict) -> dict:
    return {**DEFAULT_QUEUE, **(user.get("support_queue") or {})}


async def queue_staff(channel: str) -> list:
    """Users who should hear about tickets on this channel ("email" or "in_app")."""
    fields = {"_id": 0, "id": 1, "email": 1, "name": 1, "support_queue": 1}
    staff = await db.users.find({"is_support_staff": True, "is_blocked": {"$ne": True}}, fields).to_list(200)
    if not staff:
        return await db.users.find({"$or": [{"is_network_admin": True}, {"is_system_admin": True}]}, fields).to_list(200)
    out = []
    for u in staff:
        q = queue_settings(u)
        if q["signed_in"] and q.get(channel, True):
            out.append(u)
    return out


async def sign_in_on_login(user_id: str):
    """Koodh Support Staff land in the queue automatically when they sign in.
    Someone already in the queue (on another device) keeps their running time."""
    from datetime import datetime, timezone
    user = await db.users.find_one({"id": user_id}, {"_id": 0, "is_support_staff": 1, "support_queue": 1})
    if not user or not user.get("is_support_staff"):
        return
    q = queue_settings(user)
    if q["signed_in"] and q.get("signed_in_at"):
        return
    q["signed_in"] = True
    q["signed_in_at"] = datetime.now(timezone.utc).isoformat()
    await db.users.update_one({"id": user_id}, {"$set": {"support_queue": q}})


async def sign_out_on_logout(user_id: str):
    """Signing out of Clara also takes you out of the queue, unless you're on duty
    (or still signed in on another device)."""
    user = await db.users.find_one({"id": user_id}, {"_id": 0, "is_support_staff": 1, "support_queue": 1})
    if not user or not user.get("is_support_staff"):
        return
    q = queue_settings(user)
    if not q["signed_in"] or q.get("on_duty"):
        return
    if await db.sessions.find_one({"user_id": user_id, "active": True}, {"_id": 1}):
        return
    q["signed_in"] = False
    q["signed_in_at"] = None
    await db.users.update_one({"id": user_id}, {"$set": {"support_queue": q}})


async def is_staff(user_id: str) -> bool:
    if not user_id:
        return False
    return bool(await db.users.find_one({"id": user_id, "is_support_staff": True}, {"_id": 1}))
