"""The notification inbox and personal reminders."""
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from database import db
from services.auth import get_current_user
from services import inbox

inbox_router = APIRouter(prefix="/inbox", tags=["Inbox"])


@inbox_router.get("")
async def list_notifications(
    status: str = Query("all", pattern="^(all|unread)$"),
    kind: Optional[str] = None,
    before: Optional[str] = None,
    limit: int = Query(30, ge=1, le=100),
    current_user: dict = Depends(get_current_user),
):
    q = {"user_id": current_user["id"]}
    if status == "unread":
        q["read"] = False
    if kind:
        q["kind"] = kind
    if before:
        q["created_at"] = {"$lt": before}
    rows = await db.notifications.find(q, {"_id": 0}).sort("created_at", -1).to_list(limit + 1)
    more = len(rows) > limit
    rows = rows[:limit]
    unread = await db.notifications.count_documents({"user_id": current_user["id"], "read": False})
    return {
        "items": [inbox.public(r) for r in rows],
        "unread": unread,
        "next_before": rows[-1]["created_at"] if more and rows else None,
        "kinds": inbox.KINDS,
    }


class StatusBody(BaseModel):
    status: str = Field(..., pattern="^(online|away|dnd|focus)$")
    allow_people: List[str] = Field(default_factory=list)
    allow_kinds: List[str] = Field(default_factory=list)
    focus_minutes: Optional[int] = Field(default=None, ge=5, le=24 * 60)


async def _status_payload(user_id: str) -> dict:
    from services.team_calls import current_call_of
    status = await inbox.get_status(user_id)
    out = {"status": status}
    if status == "focus":
        out["focus"] = await inbox.get_focus(user_id)
    # What others see on top of the chosen status: in a call (yellow) or idle (grey).
    call = await current_call_of(user_id)
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "idle_since": 1}) or {}
    out["in_call"] = call
    out["idle_since"] = doc.get("idle_since")
    return out


class ActivityBody(BaseModel):
    idle: bool


@inbox_router.put("/activity")
async def set_activity(body: ActivityBody, current_user: dict = Depends(get_current_user)):
    """The browser reports when you've been inactive for a while, and when you're back."""
    if body.idle:
        # Keep the first moment you went idle ({"idle_since": None} also matches "not set").
        await db.user_presence.update_one(
            {"user_id": current_user["id"], "idle_since": None},
            {"$set": {"idle_since": inbox.iso()}},
        )
    else:
        await db.user_presence.update_one({"user_id": current_user["id"]}, {"$set": {"idle_since": None}})
    return await _status_payload(current_user["id"])


@inbox_router.get("/status")
async def my_status(current_user: dict = Depends(get_current_user)):
    return await _status_payload(current_user["id"])


@inbox_router.put("/status")
async def change_status(body: StatusBody, current_user: dict = Depends(get_current_user)):
    if body.status == "focus":
        until = None
        if body.focus_minutes:
            until = (datetime.now(timezone.utc) + timedelta(minutes=body.focus_minutes)).isoformat()
        await inbox.set_focus(current_user["id"], body.allow_people, body.allow_kinds, until)
    else:
        await inbox.set_status(current_user["id"], body.status)
    out = await _status_payload(current_user["id"])
    # Linked to Koodh Support in Noxdock: the status follows you to Noxdock, Campaigns and VDC
    from services import noxdock as NX
    if current_user.get("noxdock_linked") and NX.enabled():
        NX.report_status_later(current_user.get("email", ""), out["status"], (out.get("focus") or {}).get("until"))
    return out


@inbox_router.get("/summary")
async def summary(current_user: dict = Depends(get_current_user)):
    pipeline = [{"$match": {"user_id": current_user["id"], "read": False}},
                {"$group": {"_id": "$kind", "n": {"$sum": 1}}}]
    by_kind = {r["_id"] or "system": r["n"] async for r in db.notifications.aggregate(pipeline)}
    upcoming = await db.reminders.count_documents({"user_id": current_user["id"], "done": {"$ne": True}, "fired": {"$ne": True}})
    return {"unread": sum(by_kind.values()), "by_kind": by_kind, "upcoming_reminders": upcoming}


class ReadBody(BaseModel):
    ids: Optional[List[str]] = None
    all: bool = False
    kind: Optional[str] = None


@inbox_router.post("/read")
async def mark_read(body: ReadBody, current_user: dict = Depends(get_current_user)):
    q = {"user_id": current_user["id"], "read": False}
    if body.ids:
        q["id"] = {"$in": body.ids}
    elif body.kind:
        q["kind"] = body.kind
    elif not body.all:
        raise HTTPException(status_code=400, detail="Nothing to mark")
    res = await db.notifications.update_many(q, {"$set": {"read": True, "read_at": inbox.iso()}})
    return {"updated": res.modified_count}


@inbox_router.post("/{notification_id}/unread")
async def mark_unread(notification_id: str, current_user: dict = Depends(get_current_user)):
    res = await db.notifications.update_one({"id": notification_id, "user_id": current_user["id"]},
                                            {"$set": {"read": False}, "$unset": {"read_at": ""}})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"ok": True}


@inbox_router.delete("/{notification_id}")
async def delete_notification(notification_id: str, current_user: dict = Depends(get_current_user)):
    res = await db.notifications.delete_one({"id": notification_id, "user_id": current_user["id"]})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="Notification not found")
    return {"ok": True}


class ClearBody(BaseModel):
    scope: str = Field("read", pattern="^(read|all)$")


@inbox_router.post("/clear")
async def clear(body: ClearBody, current_user: dict = Depends(get_current_user)):
    q = {"user_id": current_user["id"]}
    if body.scope == "read":
        q["read"] = True
    res = await db.notifications.delete_many(q)
    return {"deleted": res.deleted_count}


@inbox_router.get("/away")
async def away(current_user: dict = Depends(get_current_user)):
    return {"bundle": await inbox.away_bundle(current_user["id"])}


@inbox_router.post("/away/seen")
async def away_seen(current_user: dict = Depends(get_current_user)):
    await inbox.mark_away_seen(current_user["id"])
    return {"ok": True}


# ── Reminders ───────────────────────────────────────────────────────────

class ReminderIn(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)
    note: Optional[str] = Field(None, max_length=1000)
    remind_at: datetime
    link: Optional[str] = Field(None, max_length=500)
    main_site_id: Optional[str] = None


class ReminderPatch(BaseModel):
    title: Optional[str] = Field(None, min_length=1, max_length=200)
    note: Optional[str] = Field(None, max_length=1000)
    remind_at: Optional[datetime] = None
    done: Optional[bool] = None


def _utc(dt: datetime) -> str:
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc).isoformat()


def _safe_link(link: Optional[str]) -> Optional[str]:
    # Only paths inside Clara; reminders are never a way to send people elsewhere.
    if link and link.startswith("/") and not link.startswith("//"):
        return link
    return None


@inbox_router.get("/reminders")
async def list_reminders(scope: str = Query("upcoming", pattern="^(upcoming|past|all)$"),
                         current_user: dict = Depends(get_current_user)):
    q = {"user_id": current_user["id"]}
    if scope == "upcoming":
        q["done"] = {"$ne": True}
        q["fired"] = {"$ne": True}
    elif scope == "past":
        q["$or"] = [{"done": True}, {"fired": True}]
    order = 1 if scope == "upcoming" else -1
    rows = await db.reminders.find(q, {"_id": 0}).sort("remind_at", order).to_list(200)
    return {"reminders": rows}


@inbox_router.post("/reminders")
async def create_reminder(body: ReminderIn, current_user: dict = Depends(get_current_user)):
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": current_user["id"],
        "title": body.title.strip(),
        "note": (body.note or "").strip(),
        "remind_at": _utc(body.remind_at),
        "link": _safe_link(body.link),
        "main_site_id": body.main_site_id,
        "done": False,
        "fired": False,
        "created_at": inbox.iso(),
    }
    await db.reminders.insert_one(dict(doc))
    return doc


@inbox_router.put("/reminders/{reminder_id}")
async def update_reminder(reminder_id: str, body: ReminderPatch, current_user: dict = Depends(get_current_user)):
    upd = {}
    if body.title is not None:
        upd["title"] = body.title.strip()
    if body.note is not None:
        upd["note"] = body.note.strip()
    if body.remind_at is not None:
        upd["remind_at"] = _utc(body.remind_at)
        upd["fired"] = False
    if body.done is not None:
        upd["done"] = body.done
    if not upd:
        raise HTTPException(status_code=400, detail="Nothing to change")
    res = await db.reminders.update_one({"id": reminder_id, "user_id": current_user["id"]}, {"$set": upd})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Reminder not found")
    return await db.reminders.find_one({"id": reminder_id}, {"_id": 0})


class SnoozeBody(BaseModel):
    minutes: int = Field(..., ge=5, le=60 * 24 * 14)


@inbox_router.post("/reminders/{reminder_id}/snooze")
async def snooze_reminder(reminder_id: str, body: SnoozeBody, current_user: dict = Depends(get_current_user)):
    at = (datetime.now(timezone.utc) + timedelta(minutes=body.minutes)).isoformat()
    res = await db.reminders.update_one({"id": reminder_id, "user_id": current_user["id"]},
                                        {"$set": {"remind_at": at, "fired": False, "done": False}})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Reminder not found")
    # The notification that fired it has done its job.
    await db.notifications.update_many({"user_id": current_user["id"], "group": reminder_id}, {"$set": {"read": True}})
    return await db.reminders.find_one({"id": reminder_id}, {"_id": 0})


@inbox_router.delete("/reminders/{reminder_id}")
async def delete_reminder(reminder_id: str, current_user: dict = Depends(get_current_user)):
    res = await db.reminders.delete_one({"id": reminder_id, "user_id": current_user["id"]})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="Reminder not found")
    return {"ok": True}
