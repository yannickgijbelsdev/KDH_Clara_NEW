"""Who picks up support tickets.

Koodh Support Staff are network admins flagged `is_support_staff`. Each of
them can sign in or out of the queue and choose how they hear about tickets:
`support_queue = {"signed_in": bool, "email": bool, "in_app": bool}`.

As long as nobody is marked as staff, every network admin keeps getting
everything — the way Clara worked before.
"""
from database import db

DEFAULT_QUEUE = {"signed_in": True, "email": True, "in_app": True}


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
