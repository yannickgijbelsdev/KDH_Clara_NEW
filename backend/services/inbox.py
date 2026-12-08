"""In-app notifications: the inbox behind the bell.

Everything that wants to tell a user something calls `notify()`. Delivery is
pulled, not pushed: the user's socket checks the collection every few seconds,
so it works the same with one or many workers.

A user counts as online while their socket keeps `user_presence.online_until`
in the future. What arrives while they are away is bundled: one "while you
were away" summary on return and, if they want mail, one digest email.
"""
import asyncio
import logging
import uuid
from datetime import datetime, timedelta, timezone
from typing import Iterable, Optional

from database import db
from services.avatars import avatar_url_of

logger = logging.getLogger(__name__)

KINDS = {
    "approval": "Approvals",
    "ticket": "Support",
    "task": "Tasks",
    "reminder": "Reminders",
    "mention": "Mentions",
    "social": "Social",
    "system": "System",
    "flow": "Clara Flows",
    "call": "Calls",
    "backup": "Backups",
    "security": "Security",
}

ONLINE_GRACE = timedelta(seconds=75)

# online: everything arrives live · away: bundled, with one notice · dnd: bundled, silent
# focus: only what matters arrives live (important items, chosen kinds, chosen people)
STATUSES = ("online", "away", "dnd", "focus")

# Always let these through in focus mode.
IMPORTANT_SEVERITIES = ("warning", "error")


def _focus_expired(doc: dict) -> bool:
    until = ((doc or {}).get("focus") or {}).get("until")
    return bool(until) and until <= iso()


def _now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: Optional[datetime] = None) -> str:
    return (dt or _now()).isoformat()


async def _site_path(main_site_id: Optional[str], path: Optional[str]) -> Optional[str]:
    """Turn "/content/123" into "/grk/content/123" so the link works from any site."""
    if not path or not path.startswith("/") or not main_site_id:
        return path
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "slug": 1})
    slug = (site or {}).get("slug")
    if not slug or path.startswith(f"/{slug}/") or path.startswith("/network"):
        return path
    return f"/{slug}{path}"


async def is_online(user_id: str) -> bool:
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "online_until": 1})
    return bool(doc and doc.get("online_until", "") > iso())


async def get_status(user_id: str) -> str:
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "status": 1, "focus": 1})
    status = (doc or {}).get("status")
    if status == "focus" and _focus_expired(doc):
        await set_status(user_id, "online")
        return "online"
    return status if status in STATUSES else "online"


async def get_focus(user_id: str) -> dict:
    """Focus settings: who may reach you and which kinds still come through."""
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "focus": 1, "status_since": 1}) or {}
    focus = doc.get("focus") or {}
    return {
        "allow_people": focus.get("allow_people") or [],
        "allow_kinds": focus.get("allow_kinds") or [],
        "until": focus.get("until"),
        "since": doc.get("status_since"),
    }


async def set_focus(user_id: str, allow_people: list, allow_kinds: list, until: Optional[str]):
    await db.user_presence.update_one({"user_id": user_id}, {"$set": {
        "user_id": user_id,
        "focus": {
            "allow_people": [p for p in allow_people if isinstance(p, str)][:50],
            "allow_kinds": [k for k in allow_kinds if k in KINDS],
            "until": until,
        },
    }}, upsert=True)
    await set_status(user_id, "focus")


def focus_lets_through(focus: dict, kind: str, severity: str, actor_id: Optional[str]) -> bool:
    if severity in IMPORTANT_SEVERITIES:
        return True
    if kind in (focus.get("allow_kinds") or []):
        return True
    return bool(actor_id) and actor_id in (focus.get("allow_people") or [])


async def set_status(user_id: str, status: str):
    """Store the status; `status_since` only moves when the status really changes."""
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "status": 1})
    update = {"user_id": user_id, "status": status}
    if (doc or {}).get("status") != status:
        update["status_since"] = iso()
    await db.user_presence.update_one({"user_id": user_id}, {"$set": update}, upsert=True)


async def receives_live(user_id: str, kind: str = "system", severity: str = "info", actor_id: Optional[str] = None) -> bool:
    """Connected and set to online (or in focus and this one matters);
    otherwise the notification waits in the bundle."""
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "online_until": 1, "status": 1, "focus": 1})
    if not doc or doc.get("online_until", "") <= iso():
        return False
    status = doc.get("status") or "online"
    if status == "focus":
        if _focus_expired(doc):
            return True
        if await support_gets_through(user_id, kind, actor_id):
            return True
        return focus_lets_through(doc.get("focus") or {}, kind, severity, actor_id)
    return status == "online"


SUPPORT_KINDS = ("ticket", "security", "backup")


async def support_gets_through(user_id: str, kind: str = "", actor_id: Optional[str] = None) -> bool:
    """In focus, Koodh Support Staff still get everything from Koodh Support:
    tickets, security and backup alerts, and messages or calls from support
    colleagues. Other statuses (away, do not disturb) are left alone."""
    from services.support_queue import is_staff
    if not await is_staff(user_id):
        return False
    return kind in SUPPORT_KINDS or await is_staff(actor_id)


async def notify(
    user_ids: Iterable[str],
    kind: str,
    title: str,
    body: str = "",
    *,
    link: Optional[str] = None,
    main_site_id: Optional[str] = None,
    actor: Optional[dict] = None,
    severity: str = "info",
    group: Optional[str] = None,
) -> int:
    """Store a notification for every user. The actor never notifies themselves."""
    ids = {u for u in user_ids if u}
    if actor and actor.get("id"):
        ids.discard(actor["id"])
    if not ids:
        return 0
    path = await _site_path(main_site_id, link)
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1}) if main_site_id else None
    now = iso()
    docs = []
    for uid in ids:
        online = await receives_live(uid, kind, severity, (actor or {}).get("id"))
        docs.append({
            "id": str(uuid.uuid4()),
            "user_id": uid,
            "kind": kind if kind in KINDS else "system",
            "title": (title or "").strip()[:200],
            "message": (body or "").strip()[:600],
            "link": path,
            "main_site_id": main_site_id,
            "site_name": (site or {}).get("name"),
            "actor_id": (actor or {}).get("id"),
            "actor_name": (actor or {}).get("name"),
            "actor_avatar": avatar_url_of(actor),
            "severity": severity if severity in ("info", "success", "warning", "error") else "info",
            "group": group,
            "read": False,
            "while_away": not online,
            "emailed": False,
            "created_at": now,
        })
    await db.notifications.insert_many(docs)
    return len(docs)


def notify_later(*args, **kwargs):
    """Fire-and-forget from request handlers; errors are logged, never raised."""
    async def run():
        try:
            await notify(*args, **kwargs)
        except Exception as e:
            logger.warning("Notification failed: %s", e)
    try:
        asyncio.get_running_loop().create_task(run())
    except RuntimeError:
        pass


async def user_ids_by_email(emails: Iterable[str]) -> list:
    emails = [e for e in emails if e]
    if not emails:
        return []
    rows = await db.users.find({"email": {"$in": emails}}, {"_id": 0, "id": 1}).to_list(500)
    return [r["id"] for r in rows]


async def approver_ids(main_site_id: Optional[str]) -> list:
    ids = set()
    if main_site_id:
        rows = await db.main_site_users.find(
            {"main_site_id": main_site_id, "role": {"$in": ["admin", "news_admin"]}},
            {"_id": 0, "user_id": 1}).to_list(200)
        ids |= {r["user_id"] for r in rows}
    rows = await db.users.find({"is_network_admin": True}, {"_id": 0, "id": 1}).to_list(100)
    ids |= {r["id"] for r in rows}
    return list(ids)


def public(doc: dict) -> dict:
    return {k: v for k, v in doc.items() if k not in ("_id", "emailed")}


# ── Away bundle ─────────────────────────────────────────────────────────

async def away_bundle(user_id: str) -> Optional[dict]:
    """Everything unread that arrived while the user was away, grouped by kind."""
    rows = await db.notifications.find(
        {"user_id": user_id, "while_away": True, "read": False, "away_seen": {"$ne": True}},
        {"_id": 0}).sort("created_at", -1).to_list(200)
    if not rows:
        return None
    groups = {}
    for r in rows:
        g = groups.setdefault(r.get("kind") or "system", {"kind": r.get("kind") or "system", "count": 0, "latest": []})
        g["count"] += 1
        if len(g["latest"]) < 3:
            g["latest"].append(public(r))
    ordered = sorted(groups.values(), key=lambda g: -g["count"])
    for g in ordered:
        g["label"] = KINDS.get(g["kind"], "System")
    return {"count": len(rows), "since": rows[-1]["created_at"], "groups": ordered}


async def mark_away_seen(user_id: str):
    await db.notifications.update_many({"user_id": user_id, "while_away": True, "away_seen": {"$ne": True}},
                                       {"$set": {"away_seen": True}})


# ── Reminders and away digest mails ─────────────────────────────────────

async def fire_due_reminders() -> int:
    now = iso()
    fired = 0
    async for r in db.reminders.find({"done": {"$ne": True}, "fired": {"$ne": True}, "remind_at": {"$lte": now}}, {"_id": 0}):
        claimed = await db.reminders.update_one({"id": r["id"], "fired": {"$ne": True}}, {"$set": {"fired": True, "fired_at": now}})
        if not claimed.modified_count:
            continue
        await notify([r["user_id"]], "reminder", r.get("title") or "Reminder", r.get("note") or "",
                     link=r.get("link"), main_site_id=r.get("main_site_id"), severity="warning", group=r["id"])
        fired += 1
    return fired


# How long before a show starts its presenters hear that the rundown is empty.
EMPTY_RUNDOWN_LEAD_MINUTES = 30
_SKIP_SHOW_STATUSES = ("cancelled", "canceled", "completed")


async def remind_empty_rundowns(now: Optional[datetime] = None) -> int:
    """Tell the people on a show that it starts soon while its rundown is empty.

    Show dates and times are Brussels local time. Each show gets this notice
    once (`empty_rundown_notified_at` on the show)."""
    from services.timezone_utils import BRUSSELS_TZ
    now_local = (now or _now()).astimezone(BRUSSELS_TZ)
    horizon = now_local + timedelta(minutes=EMPTY_RUNDOWN_LEAD_MINUTES)
    dates = sorted({now_local.strftime("%Y-%m-%d"), horizon.strftime("%Y-%m-%d")})
    sent = 0
    async for show in db.shows.find(
        {"date": {"$in": dates}, "empty_rundown_notified_at": {"$exists": False},
         "status": {"$nin": list(_SKIP_SHOW_STATUSES)}},
        {"_id": 0, "id": 1, "title": 1, "date": 1, "start_time": 1, "presenter_ids": 1,
         "editor_id": 1, "main_site_id": 1},
    ):
        try:
            start = datetime.strptime(f"{show['date']} {show['start_time']}", "%Y-%m-%d %H:%M").replace(tzinfo=BRUSSELS_TZ)
        except (KeyError, TypeError, ValueError):
            continue
        if not (now_local <= start <= horizon):
            continue
        if await db.rundown_items.find_one({"show_id": show["id"]}, {"_id": 1}):
            continue
        claimed = await db.shows.update_one(
            {"id": show["id"], "empty_rundown_notified_at": {"$exists": False}},
            {"$set": {"empty_rundown_notified_at": iso()}})
        if not claimed.modified_count:
            continue
        people = [u for u in (show.get("presenter_ids") or []) if u] or [show.get("editor_id")]
        minutes = max(1, round((start - now_local).total_seconds() / 60))
        title = f"{show.get('title') or 'Your show'} starts in {minutes} min"
        await notify(people, "reminder", title,
                     f"The rundown is still empty. Add the items for {start.strftime('%H:%M')} before you go on air.",
                     link=f"/shows/{show['id']}", main_site_id=show.get("main_site_id"),
                     severity="warning", group=f"empty-rundown-{show['id']}")
        sent += 1
    return sent


async def send_away_digests(min_age_minutes: int = 20) -> int:
    """One bundled mail per absent user for what piled up while they were away."""
    from services.email_service import _get_branding_info, send_email_with_config
    from services.graph_mail import get_mail_config, mail_ready
    from services.notification_prefs import prefs_of

    cutoff = iso(_now() - timedelta(minutes=min_age_minutes))
    user_ids = await db.notifications.distinct(
        "user_id", {"while_away": True, "read": False, "emailed": False, "created_at": {"$lte": cutoff}})
    if not user_ids:
        return 0
    config = await get_mail_config()
    if not config or not mail_ready(config):
        return 0
    branding = await _get_branding_info()
    sent = 0
    for uid in user_ids:
        if await is_online(uid):
            continue
        user = await db.users.find_one({"id": uid}, {"_id": 0, "email": 1, "name": 1, "preferences": 1})
        if not user or not user.get("email"):
            continue
        prefs = prefs_of(user)
        if prefs and (prefs.get("personal") or {}).get("away") is False:
            await db.notifications.update_many({"user_id": uid, "emailed": False}, {"$set": {"emailed": True}})
            continue
        rows = await db.notifications.find(
            {"user_id": uid, "while_away": True, "read": False, "emailed": False}, {"_id": 0}
        ).sort("created_at", -1).to_list(50)
        if not rows:
            continue
        html = build_away_digest_html(user.get("name") or "", rows, branding)
        subject = f"{len(rows)} new notification{'s' if len(rows) != 1 else ''} in {branding['brand_name']}"
        if await send_email_with_config(config, user["email"], subject, html):
            sent += 1
        await db.notifications.update_many({"user_id": uid, "id": {"$in": [r["id"] for r in rows]}},
                                           {"$set": {"emailed": True}})
    return sent


def build_away_digest_html(name: str, rows: list, branding: dict) -> str:
    import html as h
    import os
    base = (os.environ.get("FRONTEND_URL") or os.environ.get("REACT_APP_BACKEND_URL") or "").rstrip("/")
    items = []
    for r in rows[:25]:
        link = f"{base}{r['link']}" if r.get("link") and base else ""
        title = h.escape(r.get("title") or "")
        title = f'<a href="{h.escape(link)}" style="color:#111827;text-decoration:none">{title}</a>' if link else title
        meta = " · ".join(x for x in [KINDS.get(r.get("kind"), ""), r.get("site_name") or ""] if x)
        items.append(
            f'<tr><td style="padding:12px 0;border-bottom:1px solid #eef0f4">'
            f'<div style="font-size:14px;font-weight:600">{title}</div>'
            f'<div style="font-size:13px;color:#4b5563;margin-top:2px">{h.escape(r.get("message") or "")}</div>'
            f'<div style="font-size:11px;color:#9ca3af;margin-top:4px">{h.escape(meta)}</div></td></tr>')
    more = f'<p style="font-size:13px;color:#6b7280">And {len(rows) - 25} more in Clara.</p>' if len(rows) > 25 else ""
    first = h.escape(name.split(" ")[0]) if name else "there"
    return f"""<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:560px;margin:0 auto;padding:28px;color:#111827">
<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7380b6;font-weight:700">{h.escape(branding.get('brand_name') or 'Clara')}</div>
<h1 style="font-size:20px;margin:8px 0 4px">While you were away</h1>
<p style="font-size:14px;color:#4b5563;margin:0 0 12px">Hi {first}, this is what came in since you left.</p>
<table style="width:100%;border-collapse:collapse">{''.join(items)}</table>{more}
<p style="font-size:12px;color:#9ca3af;margin-top:20px">You get this summary only when you're signed out. Change it under Profile → Notifications.</p></div>"""


_task = None


async def _loop():
    tick = 0
    while True:
        try:
            await fire_due_reminders()
            if tick % 2 == 0:
                await remind_empty_rundowns()
            if tick % 10 == 0:
                await send_away_digests()
        except Exception as e:
            logger.warning("Inbox loop: %s", e)
        tick += 1
        await asyncio.sleep(30)


async def start_inbox_worker():
    global _task
    if _task is None or _task.done():
        _task = asyncio.create_task(_loop())
