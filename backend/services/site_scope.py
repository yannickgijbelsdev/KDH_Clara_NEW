"""Which main sites may a person see and manage?

One rule, used by the site list, every per-site endpoint and the
X-Main-Site-ID middleware, so they can't disagree:

* System admins (and the primary network admin): every site.
* Network admins who are environment admins: every site in the
  environments assigned to them in `environment_admins`, plus every site
  where they have their own role in `main_site_users`.
* Everyone else: only the sites where they have a role in `main_site_users`.

"Manage" (change settings, people, logo, delete) needs the network-admin
scope above or the `admin` role on that site.
"""
from typing import Optional

from database import db


def is_system_admin(user: dict) -> bool:
    return bool(user.get("is_system_admin") or user.get("is_primary_network_admin"))


def is_network_admin(user: dict) -> bool:
    return bool(user.get("is_network_admin") or is_system_admin(user))


async def admin_environment_ids(user: dict) -> Optional[list]:
    """None means "all environments" (system admin). A list scopes a network
    admin; an empty list means no environment at all."""
    if is_system_admin(user):
        return None
    if not is_network_admin(user):
        return []
    rows = await db.environment_admins.find({"user_id": user["id"]}, {"_id": 0, "environment_id": 1}).to_list(200)
    return [r["environment_id"] for r in rows]


async def site_roles(user_id: str) -> dict:
    """{main_site_id: role} for the person's own site memberships."""
    rows = await db.main_site_users.find({"user_id": user_id}, {"_id": 0, "main_site_id": 1, "role": 1}).to_list(1000)
    return {r["main_site_id"]: r.get("role") for r in rows}


async def visible_site_query(user: dict, admin_only: bool = False) -> Optional[dict]:
    """Mongo filter for the main sites this person may see in site lists.
    None = everything. With admin_only, own memberships count only when the
    role is admin (that is what the Network → Sites page shows)."""
    env_ids = await admin_environment_ids(user)
    if env_ids is None:
        return None
    roles = await site_roles(user["id"])
    own = [sid for sid, role in roles.items() if role == "admin" or not admin_only]
    ors = [{"id": {"$in": own}}]
    if env_ids:
        ors.append({"environment_id": {"$in": env_ids}})
    return {"$or": ors}


async def can_open_site(user: dict, main_site_id: str, need_admin: bool = False) -> bool:
    """May this person open (or, with need_admin, manage) this main site?"""
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "id": 1, "environment_id": 1})
    if not site:
        return False
    env_ids = await admin_environment_ids(user)
    if env_ids is None:
        return True
    if env_ids and site.get("environment_id") in env_ids:
        return True
    row = await db.main_site_users.find_one({"user_id": user["id"], "main_site_id": main_site_id}, {"_id": 0, "role": 1})
    if not row:
        return False
    return row.get("role") == "admin" if need_admin else True
