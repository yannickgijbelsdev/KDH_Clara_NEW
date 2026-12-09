"""Koodh Support for Clara Campaigns.

Clara Campaigns has its own accounts, so its Help button can't sign in to
Clara. Instead the Campaigns *server* calls these routes with a shared key
(CAMPAIGNS_SUPPORT_KEY, header X-Bridge-Key). Tickets land in the same Koodh
Support queue as Clara's own: staff see them under Support tickets, marked
"Clara Campaigns", and answer them the usual way. The person gets the reply
in Clara Campaigns and by email.

Protection:
- no key set → the bridge is off (503); a wrong key → 401, compared in constant time;
- every route needs the Campaigns user id, and a person only ever sees and
  answers their own tickets (user ids are namespaced `campaigns:<id>`);
- sizes are capped; staff-only fields (diagnostics, internal notes) are never returned;
- files (screen recordings, images) are only accepted as video/webm, video/mp4 or
  common image types, and only served back from a ticket the person owns, by id —
  never by storage path.
"""
import asyncio
import hmac
import os
import uuid
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, File, Form, Header, HTTPException, Query, Response, UploadFile
from pydantic import BaseModel, Field

from database import db
from routers.support_tickets import _clean_diagnostics, _get_ticket_recipients, _send_ticket_email, _ticket_email_html
from services.inbox import notify_later
from services.object_storage import get_object as s3_get_object, upload_file as s3_upload_file
from services.support_queue import queue_staff

bridge_router = APIRouter(prefix="/support-bridge", tags=["Support bridge (Clara Campaigns)"])

SOURCE = "Clara Campaigns"
USER_PREFIX = "campaigns:"
MESSAGE_FIELDS = ("id", "sender_name", "sender_role", "text", "created_at")
ATTACHMENT_FIELDS = ("id", "filename", "content_type", "size", "is_recording")
VIDEO_TYPES = {"video/webm": "webm", "video/mp4": "mp4"}
IMAGE_TYPES = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif"}
MAX_RECORDING = 50 * 1024 * 1024
MAX_IMAGE = 5 * 1024 * 1024


def _check_key(key: Optional[str]):
    expected = os.environ.get("CAMPAIGNS_SUPPORT_KEY", "")
    if len(expected) < 24:
        raise HTTPException(status_code=503, detail="Support for Clara Campaigns is not set up.")
    if not key or not hmac.compare_digest(key.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Invalid bridge key")


def _uid(external_id: str) -> str:
    external_id = (external_id or "").strip()
    if not external_id or len(external_id) > 64:
        raise HTTPException(status_code=400, detail="Missing user")
    return USER_PREFIX + external_id


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _public_ticket(t: dict, with_messages: bool = False) -> dict:
    out = {k: t.get(k) for k in ("id", "subject", "status", "created_at", "updated_at", "has_unread_user", "assigned_to_name")}
    if with_messages:
        out["messages"] = [
            {**{k: m.get(k) for k in MESSAGE_FIELDS},
             "attachments": [{k: a.get(k) for k in ATTACHMENT_FIELDS} for a in m.get("attachments") or [] if a.get("id")]}
            for m in t.get("messages") or [] if not m.get("internal")
        ]
    return out


async def _own(ticket_id: str, uid: str) -> dict:
    t = await db.support_tickets.find_one({"id": ticket_id, "user_id": uid}, {"_id": 0})
    if not t:
        raise HTTPException(status_code=404, detail="Ticket not found")
    return t


class BridgeUser(BaseModel):
    id: str = Field(max_length=64)
    email: str = Field(default="", max_length=254)
    name: str = Field(default="", max_length=120)


class BridgeTicket(BaseModel):
    user: BridgeUser
    subject: str = Field(min_length=3, max_length=200)
    description: str = Field(min_length=3, max_length=10000)
    steps_tried: str = Field(default="", max_length=4000)
    page_url: str = Field(default="", max_length=500)
    workspace: str = Field(default="", max_length=120)
    diagnostics: Optional[dict] = None


class BridgeMessage(BaseModel):
    user: BridgeUser
    text: str = Field(min_length=1, max_length=10000)


@bridge_router.post("/tickets")
async def bridge_create(body: BridgeTicket, x_bridge_key: Optional[str] = Header(None)):
    _check_key(x_bridge_key)
    uid = _uid(body.user.id)
    now = _now()
    ticket = {
        "id": str(uuid.uuid4())[:12],
        "subject": body.subject.strip(),
        "description": body.description.strip(),
        "error_message": "",
        "steps_tried": body.steps_tried.strip(),
        "page_url": body.page_url,
        "main_site_id": "",
        "site_name": f"{SOURCE} · {body.workspace}" if body.workspace else SOURCE,
        "source": "campaigns",
        "diagnostics": _clean_diagnostics(body.diagnostics),
        "status": "open",
        "user_id": uid,
        "user_name": body.user.name or body.user.email,
        "user_email": body.user.email,
        "messages": [{"id": str(uuid.uuid4())[:8], "sender_id": uid, "sender_name": body.user.name or body.user.email,
                      "sender_role": "user", "text": body.description.strip(), "attachments": [], "created_at": now}],
        "has_unread_user": False,
        "has_unread_admin": True,
        "created_at": now,
        "updated_at": now,
    }
    await db.support_tickets.insert_one(dict(ticket))
    actor = {"id": uid, "name": ticket["user_name"]}
    staff = await queue_staff("in_app")
    notify_later([a["id"] for a in staff], "ticket", f"New support ticket from {SOURCE}: {ticket['subject']}",
                 ticket["description"][:200], link=f"/network?section=support-tickets&ticket={ticket['id']}", actor=actor)

    async def _mail():
        html = _ticket_email_html(ticket["id"], ticket["subject"], f"New ticket via {SOURCE}", ticket["description"], ticket["user_name"])
        await _send_ticket_email(ticket["id"], f"[Clara Support] New: {ticket['subject']}", html, await _get_ticket_recipients(ticket))
    asyncio.create_task(_mail())
    return _public_ticket(ticket, with_messages=True)


@bridge_router.get("/tickets")
async def bridge_list(user: str = Query(..., max_length=64), x_bridge_key: Optional[str] = Header(None)):
    _check_key(x_bridge_key)
    rows = await db.support_tickets.find({"user_id": _uid(user)}, {"_id": 0, "messages": 0, "diagnostics": 0}) \
        .sort("updated_at", -1).to_list(100)
    return {"tickets": [_public_ticket(t) for t in rows],
            "unread": sum(1 for t in rows if t.get("has_unread_user"))}


@bridge_router.get("/tickets/{ticket_id}")
async def bridge_get(ticket_id: str, user: str = Query(..., max_length=64), x_bridge_key: Optional[str] = Header(None)):
    _check_key(x_bridge_key)
    t = await _own(ticket_id, _uid(user))
    if t.get("has_unread_user"):
        await db.support_tickets.update_one({"id": ticket_id}, {"$set": {"has_unread_user": False}})
        t["has_unread_user"] = False
    return _public_ticket(t, with_messages=True)


@bridge_router.post("/tickets/{ticket_id}/messages")
async def bridge_reply(ticket_id: str, body: BridgeMessage, x_bridge_key: Optional[str] = Header(None)):
    _check_key(x_bridge_key)
    uid = _uid(body.user.id)
    t = await _own(ticket_id, uid)
    if t.get("status") == "closed":
        raise HTTPException(status_code=400, detail="This ticket is closed. Open a new one if you still need help.")
    msg = {"id": str(uuid.uuid4())[:8], "sender_id": uid, "sender_name": t.get("user_name") or body.user.name,
           "sender_role": "user", "text": body.text.strip(), "attachments": [], "created_at": _now()}
    upd = {"updated_at": msg["created_at"], "has_unread_admin": True, "has_unread_user": False}
    if t.get("status") == "solved":
        upd["status"] = "open"  # a reply on a solved ticket reopens it
    await db.support_tickets.update_one({"id": ticket_id}, {"$set": upd, "$push": {"messages": msg}})
    staff = await queue_staff("in_app")
    notify_later([a["id"] for a in staff], "ticket", f"{t.get('user_name') or 'A Campaigns user'} replied on “{t['subject']}”",
                 msg["text"][:200], link=f"/network?section=support-tickets&ticket={ticket_id}",
                 actor={"id": uid, "name": t.get("user_name")})
    t["messages"] = [*(t.get("messages") or []), msg]
    t.update(upd)
    return _public_ticket(t, with_messages=True)


def _sniff(head: bytes, content_type: str) -> bool:
    """The bytes must really be what the type says (no HTML posing as a video)."""
    if content_type == "video/webm":
        return head.startswith(b"\x1a\x45\xdf\xa3")
    if content_type == "video/mp4":
        return head[4:8] == b"ftyp"
    if content_type == "image/png":
        return head.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/jpeg":
        return head.startswith(b"\xff\xd8\xff")
    if content_type == "image/gif":
        return head[:6] in (b"GIF87a", b"GIF89a")
    if content_type == "image/webp":
        return head[:4] == b"RIFF" and head[8:12] == b"WEBP"
    return False


@bridge_router.post("/tickets/{ticket_id}/files")
async def bridge_upload(
    ticket_id: str,
    user: str = Query(..., max_length=64),
    kind: str = Form("image"),
    text: str = Form("", max_length=2000),
    file: UploadFile = File(...),
    x_bridge_key: Optional[str] = Header(None),
):
    """Add a screen recording or an image to the person's own ticket, as a message."""
    _check_key(x_bridge_key)
    uid = _uid(user)
    t = await _own(ticket_id, uid)
    if t.get("status") == "closed":
        raise HTTPException(status_code=400, detail="This ticket is closed. Open a new one if you still need help.")
    content_type = (file.content_type or "").split(";")[0].strip().lower()
    recording = kind == "recording"
    allowed = VIDEO_TYPES if recording else IMAGE_TYPES
    if content_type not in allowed:
        raise HTTPException(status_code=400, detail="Send a screen recording (WebM or MP4) or an image (PNG, JPG, WebP, GIF).")
    limit = MAX_RECORDING if recording else MAX_IMAGE
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise HTTPException(status_code=400, detail=f"That file is too large (max {limit // 1048576} MB).")
    if not data or not _sniff(data[:16], content_type):
        raise HTTPException(status_code=400, detail="That file couldn't be read. Try again.")
    filename = f"{'recording' if recording else 'image'}.{allowed[content_type]}"
    try:
        stored = await asyncio.to_thread(s3_upload_file, data, filename, content_type, "recordings" if recording else "tickets")
    except Exception:
        raise HTTPException(status_code=502, detail="The file couldn't be stored. Try again in a moment.")
    now = _now()
    attachment = {"id": str(uuid.uuid4())[:8], "filename": filename, "content_type": content_type,
                  "storage_path": stored["storage_path"], "url": f"/api/support-tickets/files/{stored['storage_path']}",
                  "size": len(data), "uploaded_at": now}
    if recording:
        attachment["is_recording"] = True
    msg = {"id": str(uuid.uuid4())[:8], "sender_id": uid, "sender_name": t.get("user_name") or "",
           "sender_role": "user", "text": text.strip() or ("Screen recording" if recording else "Image"),
           "attachments": [attachment], "created_at": now}
    upd = {"updated_at": now, "has_unread_admin": True, "has_unread_user": False}
    if t.get("status") == "solved":
        upd["status"] = "open"
    await db.support_tickets.update_one({"id": ticket_id}, {"$set": upd, "$push": {"messages": msg}})
    staff = await queue_staff("in_app")
    notify_later([a["id"] for a in staff], "ticket",
                 f"{t.get('user_name') or 'A Campaigns user'} added a {'screen recording' if recording else 'picture'} to “{t['subject']}”",
                 msg["text"][:200], link=f"/network?section=support-tickets&ticket={ticket_id}",
                 actor={"id": uid, "name": t.get("user_name")})
    t["messages"] = [*(t.get("messages") or []), msg]
    t.update(upd)
    return _public_ticket(t, with_messages=True)


@bridge_router.get("/tickets/{ticket_id}/files/{attachment_id}")
async def bridge_file(ticket_id: str, attachment_id: str, user: str = Query(..., max_length=64),
                      x_bridge_key: Optional[str] = Header(None)):
    """A file from the person's own ticket (theirs or one Koodh Support sent them)."""
    _check_key(x_bridge_key)
    t = await _own(ticket_id, _uid(user))
    found = next((a for m in t.get("messages") or [] if not m.get("internal")
                  for a in m.get("attachments") or [] if a.get("id") == attachment_id and a.get("storage_path")), None)
    if not found:
        raise HTTPException(status_code=404, detail="File not found")
    try:
        data, content_type = await asyncio.to_thread(s3_get_object, found["storage_path"])
    except Exception:
        raise HTTPException(status_code=404, detail="File not found")
    return Response(content=data, media_type=found.get("content_type") or content_type,
                    headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"})
