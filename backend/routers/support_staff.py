"""Koodh Support Staff: the support queue and announcements to every site."""
import uuid
from datetime import datetime, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from database import db
from services.avatars import avatar_url_of
from services.auth import get_current_user
from services.inbox import notify
from services.support_queue import queue_settings

support_staff_router = APIRouter(prefix="/support-staff", tags=["Support staff"])
announcements_router = APIRouter(prefix="/announcements", tags=["Announcements"])

STYLES = ("banner", "popup", "login")
SEVERITIES = ("info", "success", "warning", "maintenance")


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _is_admin(user: dict) -> bool:
    return bool(user.get("is_network_admin") or user.get("is_system_admin") or user.get("is_primary_network_admin"))


async def require_staff(current_user: dict = Depends(get_current_user)) -> dict:
    if not (current_user.get("is_support_staff") or current_user.get("is_system_admin") or current_user.get("is_primary_network_admin")):
        raise HTTPException(status_code=403, detail="Koodh Support Staff only")
    return current_user


# ── Accounts: reset someone's two-factor authentication ───────────────────
# For people who lost their phone or authenticator app. The reset signs them
# out everywhere; at their next login Clara makes them set 2FA up again.

class MfaResetRequest(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)


def _account(u: dict) -> dict:
    return {
        "id": u["id"], "name": u.get("name"), "email": u.get("email"), "avatar": avatar_url_of(u),
        "mfa_enabled": bool(u.get("totp_enabled")), "mfa_enabled_at": u.get("totp_enabled_at"),
        "mfa_reset_at": (u.get("mfa_reset") or {}).get("at"),
        "is_support_staff": bool(u.get("is_support_staff")), "is_blocked": bool(u.get("is_blocked")),
    }


@support_staff_router.get("/users")
async def find_accounts(q: str = "", current_user: dict = Depends(require_staff)):
    import re
    q = (q or "").strip()[:100]
    if len(q) < 2:
        return {"users": []}
    rx = {"$regex": re.escape(q), "$options": "i"}
    fields = {"_id": 0, "id": 1, "name": 1, "email": 1, "avatar": 1, "totp_enabled": 1, "totp_enabled_at": 1,
              "mfa_reset": 1, "is_support_staff": 1, "is_blocked": 1}
    users = await db.users.find({"$or": [{"name": rx}, {"email": rx}]}, fields).sort("name", 1).to_list(20)
    return {"users": [_account(u) for u in users]}


@support_staff_router.post("/users/{user_id}/reset-mfa")
async def reset_mfa(user_id: str, body: MfaResetRequest, request: Request, current_user: dict = Depends(require_staff)):
    from services.audit import get_client_ip, log_action
    if user_id == current_user["id"]:
        raise HTTPException(status_code=400, detail="You can't reset your own two-factor authentication. Ask a colleague.")
    target = await db.users.find_one({"id": user_id}, {"_id": 0, "id": 1, "name": 1, "email": 1, "is_support_staff": 1,
                                                        "is_system_admin": 1, "is_primary_network_admin": 1})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    boss = current_user.get("is_system_admin") or current_user.get("is_primary_network_admin")
    if (target.get("is_support_staff") or target.get("is_system_admin") or target.get("is_primary_network_admin")) and not boss:
        raise HTTPException(status_code=403, detail="Only a system admin can reset 2FA for Koodh Support Staff or system admins.")
    now = _now()
    await db.users.update_one({"id": user_id}, {
        "$set": {"totp_enabled": False, "mfa_reset": {"at": now, "by_id": current_user["id"],
                                                       "by_name": current_user.get("name"), "reason": body.reason.strip()}},
        "$unset": {"totp_secret": "", "totp_secret_pending": "", "backup_codes_hashed": "", "backup_codes_pending": "",
                   "totp_enabled_at": "", "totp_last_step": "", "totp_skip_count": ""},
    })
    # Signed out everywhere: the next login asks for a new 2FA setup.
    ended = await db.sessions.update_many({"user_id": user_id, "active": True},
                                          {"$set": {"active": False, "ended_at": now, "terminated_by": current_user["id"]}})
    ip = get_client_ip(request)
    await log_action(
        action="2FA reset by Koodh Support", category="auth", user_id=current_user["id"],
        user_name=current_user.get("name"), user_email=current_user.get("email"), ip_address=ip,
        target_type="user", target_id=user_id, target_name=target.get("email"),
        details={"reason": body.reason.strip(), "sessions_ended": ended.modified_count},
    )
    try:
        await notify([user_id], "security", "Your two-factor authentication was reset",
                     f"{current_user.get('name') or 'Koodh Support'} reset it. Set it up again when you sign in.")
    except Exception:
        pass
    return {"reset": True, "user": _account({**target, "totp_enabled": False, "mfa_reset": {"at": now}}),
            "sessions_ended": ended.modified_count}


# ── The queue ───────────────────────────────────────────────────────────

OPEN_STATUSES = ["open", "searching"]
TICKET_FIELDS = {"_id": 0, "id": 1, "subject": 1, "site_name": 1, "user_name": 1, "status": 1, "created_at": 1,
                 "updated_at": 1, "has_unread_admin": 1, "assigned_to": 1, "assigned_to_name": 1}


async def _presence(user_ids: list) -> dict:
    """user id -> "online" / "away" / "dnd" / "focus", only for people connected right now."""
    now = _now()
    docs = await db.user_presence.find(
        {"user_id": {"$in": user_ids}, "online_until": {"$gt": now}},
        {"_id": 0, "user_id": 1, "status": 1},
    ).to_list(len(user_ids) or 1)
    return {d["user_id"]: d.get("status") or "online" for d in docs}


@support_staff_router.get("/me")
async def my_queue(current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_support_staff"):
        return {"is_staff": False}
    queue = queue_settings(current_user)
    # Signed in before we kept the time: start counting from now.
    if queue["signed_in"] and not queue.get("signed_in_at"):
        queue["signed_in_at"] = _now()
        await db.users.update_one({"id": current_user["id"]}, {"$set": {"support_queue": queue}})
    open_count = await db.support_tickets.count_documents({"status": "open"})
    waiting = await db.support_tickets.count_documents({"has_unread_admin": True})
    tickets = await db.support_tickets.find(
        {"$or": [{"status": {"$in": OPEN_STATUSES}}, {"has_unread_admin": True}]}, TICKET_FIELDS
    ).sort("updated_at", -1).to_list(50)
    staff = await db.users.find(
        {"is_support_staff": True, "is_blocked": {"$ne": True}},
        {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1, "support_queue": 1},
    ).to_list(100)
    presence = await _presence([u["id"] for u in staff])

    def person(u):
        q = queue_settings(u)
        return {
            "id": u["id"], "name": u.get("name"), "avatar_url": avatar_url_of(u),
            "signed_in": q["signed_in"], "signed_in_at": q.get("signed_in_at") if q["signed_in"] else None,
            "online": u["id"] in presence, "presence": presence.get(u["id"]),
        }

    return {
        "is_staff": True,
        "queue": queue,
        "me": person({**current_user, "support_queue": queue}),
        "stats": {"open": open_count, "waiting": waiting,
                  "mine": sum(1 for t in tickets if t.get("assigned_to") == current_user["id"] and t.get("status") in OPEN_STATUSES)},
        "tickets": tickets,
        "colleagues": [person(u) for u in staff if u["id"] != current_user["id"]],
    }


class QueuePatch(BaseModel):
    signed_in: Optional[bool] = None
    email: Optional[bool] = None
    in_app: Optional[bool] = None
    on_duty: Optional[bool] = None  # stay in the queue after signing out of Clara


@support_staff_router.put("/me")
async def update_my_queue(body: QueuePatch, current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_support_staff"):
        raise HTTPException(status_code=403, detail="Koodh Support Staff only")
    q = queue_settings(current_user)
    was_in = q["signed_in"]
    q.update({k: v for k, v in body.dict().items() if v is not None})
    if q["signed_in"] and (not was_in or not q.get("signed_in_at")):
        q["signed_in_at"] = _now()
    elif not q["signed_in"]:
        q["signed_in_at"] = None
    await db.users.update_one({"id": current_user["id"]}, {"$set": {"support_queue": q}})
    return {"queue": q}


class StaffFlag(BaseModel):
    enabled: bool


@support_staff_router.put("/members/{user_id}")
async def set_staff(user_id: str, body: StaffFlag, current_user: dict = Depends(get_current_user)):
    """Mark a network admin as Koodh Support Staff (network-wide setting)."""
    if not _is_admin(current_user):
        raise HTTPException(status_code=403, detail="Network admin access required")
    target = await db.users.find_one({"id": user_id}, {"_id": 0, "id": 1, "is_network_admin": 1, "is_system_admin": 1})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if body.enabled and not (target.get("is_network_admin") or target.get("is_system_admin")):
        raise HTTPException(status_code=400, detail="Only network admins can join Koodh Support Staff")
    update = {"is_support_staff": body.enabled}
    if body.enabled:
        update["support_queue"] = {"signed_in": True, "email": True, "in_app": True, "signed_in_at": _now()}
    await db.users.update_one({"id": user_id}, {"$set": update})
    return {"id": user_id, "is_support_staff": body.enabled}


@support_staff_router.put("/members/{user_id}/dev-mode")
async def set_dev_mode_access(user_id: str, body: StaffFlag, current_user: dict = Depends(get_current_user)):
    """Who may use development mode (it turns on by itself when they sign in)."""
    if not _is_admin(current_user):
        raise HTTPException(status_code=403, detail="Network admin access required")
    from services import noxdock as NX
    if NX.enabled():
        raise HTTPException(status_code=409, detail="Dev mode is set per colleague in Noxdock now (Koodh Support staff → Accounts)")
    target = await db.users.find_one({"id": user_id}, {"_id": 0, "id": 1, "is_network_admin": 1, "is_system_admin": 1})
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if body.enabled and not (target.get("is_network_admin") or target.get("is_system_admin")):
        raise HTTPException(status_code=400, detail="Only network admins can use development mode")
    await db.users.update_one({"id": user_id}, {"$set": {"dev_mode_access": body.enabled}})
    return {"id": user_id, "dev_mode_access": body.enabled}


# ── Announcements ───────────────────────────────────────────────────────

class AnnouncementIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=140)
    body: str = Field("", max_length=2000)
    style: str = Field("banner", pattern="^(banner|popup|login)$")
    severity: str = Field("info", pattern="^(info|success|warning|maintenance)$")
    site_ids: List[str] = []          # empty: every site
    ends_at: Optional[datetime] = None
    link: Optional[str] = Field(None, max_length=500)
    also_inbox: bool = False


def _iso(dt: Optional[datetime]) -> Optional[str]:
    if not dt:
        return None
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


async def _audience(site_ids: List[str]) -> List[str]:
    if site_ids:
        rows = await db.main_site_users.find({"main_site_id": {"$in": site_ids}}, {"_id": 0, "user_id": 1}).to_list(20000)
        ids = {r["user_id"] for r in rows}
    else:
        ids = {u["id"] async for u in db.users.find({"is_blocked": {"$ne": True}}, {"_id": 0, "id": 1})}
    return list(ids)


@support_staff_router.post("/announcements")
async def create_announcement(body: AnnouncementIn, current_user: dict = Depends(require_staff)):
    link = body.link if body.link and (body.link.startswith("/") or body.link.startswith("https://")) else None
    sites = []
    if body.site_ids:
        sites = await db.main_sites.find({"id": {"$in": body.site_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(500)
        if not sites:
            raise HTTPException(status_code=400, detail="None of these sites exist")
    doc = {
        "id": str(uuid.uuid4()),
        "title": body.title.strip(),
        "body": body.body.strip(),
        "style": body.style,
        "severity": body.severity,
        "site_ids": [s["id"] for s in sites],
        "site_names": [s["name"] for s in sites],
        "link": link,
        "starts_at": _now(),
        "ends_at": _iso(body.ends_at),
        "active": True,
        "created_by": current_user["id"],
        "created_by_name": current_user.get("name"),
        "created_at": _now(),
    }
    await db.announcements.insert_one(dict(doc))
    if body.also_inbox:
        await notify(await _audience(doc["site_ids"]), "system", doc["title"], doc["body"][:600],
                     link=link if link and link.startswith("/") else None, actor=current_user,
                     severity="warning" if body.severity in ("warning", "maintenance") else "info", group=f"announcement:{doc['id']}")
    return doc


@support_staff_router.get("/announcements")
async def list_announcements(current_user: dict = Depends(require_staff)):
    rows = await db.announcements.find({}, {"_id": 0}).sort("created_at", -1).to_list(50)
    now = _now()
    for r in rows:
        r["live"] = r.get("active") and (not r.get("ends_at") or r["ends_at"] > now)
        r["seen"] = await db.announcement_views.count_documents({"announcement_id": r["id"]})
    return {"announcements": rows}


@support_staff_router.post("/announcements/{announcement_id}/end")
async def end_announcement(announcement_id: str, current_user: dict = Depends(require_staff)):
    res = await db.announcements.update_one({"id": announcement_id}, {"$set": {"active": False, "ended_at": _now(), "ended_by": current_user["id"]}})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Announcement not found")
    return {"ok": True}


_nx_cache = {"at": 0.0, "rows": []}


async def _noxdock_announcements() -> list:
    """Announcements made in Noxdock (Koodh Support's platform), at most once a minute."""
    import time
    from services import noxdock as NX
    if not NX.enabled():
        return []
    if time.time() - _nx_cache["at"] > 60:
        try:
            res = await NX.signed("GET", "/api/integrations/announcements", timeout=5)
            _nx_cache["rows"] = [{"id": f"nx-{a['id']}", "title": a.get("title"), "body": a.get("text", ""), "style": a.get("style", "banner"),
                                  "severity": a.get("severity", "info"), "created_at": a.get("created_at"), "created_by_name": a.get("by")}
                                 for a in res.get("announcements", [])]
        except Exception:  # noqa: BLE001 — keep showing the last known ones
            pass
        _nx_cache["at"] = time.time()
    return list(_nx_cache["rows"])


@announcements_router.get("/active")
async def active_for_me(current_user: dict = Depends(get_current_user)):
    now = _now()
    rows = await db.announcements.find(
        {"active": True, "$or": [{"ends_at": None}, {"ends_at": {"$gt": now}}]}, {"_id": 0}
    ).sort("created_at", -1).to_list(30)
    rows += await _noxdock_announcements()
    if not rows:
        return {"announcements": []}
    seen = {v["announcement_id"] async for v in db.announcement_views.find(
        {"user_id": current_user["id"], "dismissed": True}, {"_id": 0, "announcement_id": 1})}
    my_sites = None
    if not current_user.get("is_network_admin"):
        my_sites = {r["main_site_id"] async for r in db.main_site_users.find({"user_id": current_user["id"]}, {"_id": 0, "main_site_id": 1})}
    out = []
    for r in rows:
        if r["id"] in seen:
            continue
        if r.get("site_ids") and my_sites is not None and not (set(r["site_ids"]) & my_sites):
            continue
        out.append({k: r.get(k) for k in ("id", "title", "body", "style", "severity", "link", "created_at", "created_by_name")})
    return {"announcements": out}


@announcements_router.post("/{announcement_id}/dismiss")
async def dismiss(announcement_id: str, current_user: dict = Depends(get_current_user)):
    await db.announcement_views.update_one(
        {"announcement_id": announcement_id, "user_id": current_user["id"]},
        {"$set": {"announcement_id": announcement_id, "user_id": current_user["id"], "dismissed": True, "at": _now()}},
        upsert=True)
    return {"ok": True}


# ── Seasonal themes (Koodh Support switches them on for every site or some) ──

THEMES = {
    "christmas": {"name": "Christmas", "description": "Light snowfall, snow at the bottom and Santa's sleigh flying a lap now and then."},
}


class ThemeIn(BaseModel):
    theme: Optional[str] = None          # None: off
    site_ids: List[str] = []             # empty: every site


@support_staff_router.get("/theme")
async def get_theme(current_user: dict = Depends(require_staff)):
    doc = await db.seasonal_themes.find_one({"id": "current"}, {"_id": 0}) or {}
    return {"themes": [{"id": k, **v} for k, v in THEMES.items()], "current": doc or None}


@support_staff_router.put("/theme")
async def set_theme(body: ThemeIn, current_user: dict = Depends(require_staff)):
    if body.theme and body.theme not in THEMES:
        raise HTTPException(status_code=400, detail="Unknown theme")
    doc = {"id": "current", "theme": body.theme, "site_ids": body.site_ids if body.theme else [],
           "set_by": current_user["id"], "set_by_name": current_user.get("name"), "set_at": _now()}
    await db.seasonal_themes.update_one({"id": "current"}, {"$set": doc}, upsert=True)
    return doc


@announcements_router.get("/theme")
async def theme_for_me(request: Request, current_user: dict = Depends(get_current_user)):
    """The seasonal theme for the site you're on (or anywhere, when it's on for every site)."""
    doc = await db.seasonal_themes.find_one({"id": "current"}, {"_id": 0}) or {}
    theme = doc.get("theme")
    if not theme:
        return {"theme": None}
    sites = doc.get("site_ids") or []
    if sites:
        here = request.headers.get("X-Main-Site-ID")
        if not here or here not in sites:
            return {"theme": None}
    return {"theme": theme}
