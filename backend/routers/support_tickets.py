"""Support Tickets — Full CRUD with messenger-style messages, status tracking, and email notifications."""
import re
import uuid
import asyncio
import logging
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Query, Request, Response
import json
from pydantic import BaseModel
from typing import Optional, List
from database import db
from services.auth import get_current_user
from services.object_storage import upload_file as s3_upload_file, get_object as s3_get_object
from services.graph_mail import get_mail_config, mail_ready
from services.inbox import notify_later
from services.support_queue import queue_staff

logger = logging.getLogger(__name__)

support_router = APIRouter(prefix="/support-tickets", tags=["Support Tickets"])

# --- Models ---

class CreateTicketBody(BaseModel):
    subject: str
    description: str
    error_message: Optional[str] = ""
    steps_tried: Optional[str] = ""
    page_url: Optional[str] = ""
    main_site_id: Optional[str] = ""
    diagnostics: Optional[dict] = None  # environment, detected problem and the page/API trail from the browser

class AssignBody(BaseModel):
    user_id: Optional[str] = None  # None: nobody


class UpdateStatusBody(BaseModel):
    status: str  # open, searching, solved, closed

class AddMessageBody(BaseModel):
    text: str
    attachments: Optional[List[dict]] = []

# --- Helpers ---

VALID_STATUSES = ["open", "searching", "solved", "closed"]
COUNTER_STATUSES = ["open"]  # Only "open" counts towards the badge

async def _send_ticket_email(ticket_id: str, subject: str, body_html: str, recipients: List[str]):
    """Send email notification to all relevant parties."""
    try:
        from services.email_service import send_email_with_config
        smtp_config = await get_mail_config()
        if not smtp_config or not mail_ready(smtp_config):
            return
        for email in recipients:
            if email:
                asyncio.create_task(
                    send_email_with_config(smtp_config, email, subject, body_html)
                )
    except Exception:
        pass

async def _get_ticket_recipients(ticket: dict) -> List[str]:
    """Get all email recipients for a ticket: creator, support email, network admins."""
    recipients = set()
    # Ticket creator
    if ticket.get("user_email"):
        recipients.add(ticket["user_email"])
    # Support email
    recipients.add("support.clara@koodh.com")
    # Support staff signed in to the queue (all network admins while no staff is set)
    for a in await queue_staff("email"):
        if a.get("email"):
            recipients.add(a["email"])
    return list(recipients)

def _ticket_email_html(ticket_id: str, ticket_subject: str, action: str, detail: str, actor_name: str) -> str:
    return f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px;">
      <div style="background: #f8f8f8; border-radius: 16px; padding: 24px; border: 1px solid #e4e4e7;">
        <h2 style="margin: 0 0 8px; font-size: 16px; color: #18181b;">Support Ticket Update</h2>
        <p style="margin: 0 0 16px; font-size: 13px; color: #71717a;">Ticket: {ticket_subject}</p>
        <div style="background: white; border-radius: 12px; padding: 16px; border: 1px solid #e4e4e7;">
          <p style="margin: 0 0 4px; font-size: 12px; color: #a1a1aa;">{actor_name} &mdash; {action}</p>
          <p style="margin: 0; font-size: 14px; color: #27272a;">{detail}</p>
        </div>
        <p style="margin: 16px 0 0; font-size: 11px; color: #a1a1aa;">Ticket ID: {ticket_id}</p>
      </div>
    </div>
    """

MAX_DIAGNOSTICS = 400_000


def _clean_diagnostics(diag: Optional[dict]) -> Optional[dict]:
    """Keep the browser's report within bounds; drop the oldest trail events first."""
    if not isinstance(diag, dict):
        return None
    out = {
        "environment": diag.get("environment") if isinstance(diag.get("environment"), dict) else {},
        "problem": diag.get("problem") if isinstance(diag.get("problem"), dict) else None,
        "trail": [e for e in (diag.get("trail") or []) if isinstance(e, dict)][-300:],
        "received_at": datetime.now(timezone.utc).isoformat(),
    }
    while out["trail"] and len(json.dumps(out, default=str)) > MAX_DIAGNOSTICS:
        out["trail"] = out["trail"][len(out["trail"]) // 4 or 1:]
    trail = out["trail"]
    out["summary"] = {
        "pages": sum(1 for e in trail if e.get("type") == "page"),
        "requests": sum(1 for e in trail if e.get("type") == "api"),
        "failed_requests": sum(1 for e in trail if e.get("type") == "api" and ((e.get("status") or 0) >= 400 or e.get("network"))),
        "errors": sum(1 for e in trail if e.get("type") == "error"),
    }
    return out




# --- Noxdock: when Koodh Support runs on Noxdock, this API passes everything on to it ---
from services import noxdock as NX  # noqa: E402

_NX_STATUS = {"open": "open", "in_progress": "searching", "waiting": "waiting", "solved": "solved", "closed": "closed"}


def _nx_attachment(a: dict) -> dict:
    return {"id": a.get("id"), "filename": a.get("name"), "content_type": a.get("type"), "size": a.get("size"),
            "url": f"/api/noxdock/files/{a.get('id')}", "is_recording": str(a.get("type", "")).startswith("video/"), "nx": True}


def _nx_ticket(t: dict, user: dict) -> dict:
    """A Noxdock ticket in the shape Clara's Help panel knows."""
    out = {"id": t["id"], "number": t.get("number"), "subject": t.get("subject"), "status": _NX_STATUS.get(t.get("status"), t.get("status")),
           "user_id": user["id"], "user_name": user.get("name", ""), "user_email": user.get("email", ""), "site_name": t.get("tenant_name", ""),
           "assigned_to_name": t.get("agent"), "has_unread_user": bool(t.get("unread")), "has_unread_admin": False,
           "created_at": t.get("created_at"), "updated_at": t.get("updated_at"), "via": "noxdock"}
    if "messages" in t:
        out["messages"] = [{"id": m["id"], "sender_id": user["id"] if m["by_kind"] == "customer" else "", "sender_name": m.get("by_name", ""),
                            "sender_role": "user" if m["by_kind"] == "customer" else "admin", "is_system": m["by_kind"] == "system",
                            "text": m.get("text", ""), "attachments": [_nx_attachment(a) for a in m.get("attachments") or [] if a.get("id")],
                            "created_at": m.get("at")} for m in t["messages"]]
    return out


async def _nx_site(request: Request, user: dict):
    from routers.noxdock import site_of
    return await site_of(request, user)


async def _nx_upload(file: UploadFile, user: dict, limit: int) -> dict:
    content = await file.read()
    if len(content) > limit:
        raise HTTPException(status_code=413, detail=f"File too large (max {limit // (1024 * 1024)}MB)")
    res = await NX.as_customer(user, None, "POST", "/files", files={"file": (file.filename or "file", content, file.content_type or "application/octet-stream")}, timeout=120)
    return {"attachment": _nx_attachment(res)}


# --- Endpoints ---

@support_router.post("")
async def create_ticket(body: CreateTicketBody, request: Request, current_user: dict = Depends(get_current_user)):
    """Create a new support ticket."""
    if NX.enabled():
        site = await _nx_site(request, current_user)
        t = await NX.as_customer(current_user, site, "POST", "/tickets", json_body={
            "subject": body.subject[:200], "text": "\n\n".join(x for x in [body.description, body.error_message and f"Error: {body.error_message}",
                                                                          body.steps_tried and f"Tried: {body.steps_tried}"] if x)[:20000] or body.subject,
            "page_url": body.page_url or "", "diagnostics": _clean_diagnostics(body.diagnostics) or {}}, page_url=body.page_url or "")
        return {"id": t["id"], "status": _NX_STATUS.get(t["status"], "open")}
    ticket_id = str(uuid.uuid4())[:12]
    main_site_id = body.main_site_id or request.headers.get("X-Main-Site-ID") or ""
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1, "slug": 1}) if main_site_id else None
    ticket = {
        "id": ticket_id,
        "subject": body.subject,
        "description": body.description,
        "error_message": body.error_message or "",
        "steps_tried": body.steps_tried or "",
        "page_url": body.page_url or "",
        "main_site_id": main_site_id,
        "site_name": (site or {}).get("name", ""),
        "diagnostics": _clean_diagnostics(body.diagnostics),
        "status": "open",
        "user_id": current_user.get("id", ""),
        "user_name": current_user.get("name", ""),
        "user_email": current_user.get("email", ""),
        "messages": [
            {
                "id": str(uuid.uuid4())[:8],
                "sender_id": current_user.get("id", ""),
                "sender_name": current_user.get("name", ""),
                "sender_role": "user",
                "text": body.description,
                "attachments": [],
                "created_at": datetime.now(timezone.utc).isoformat(),
            }
        ],
        "has_unread_user": False,
        "has_unread_admin": True,
        "created_at": datetime.now(timezone.utc).isoformat(),
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    await db.support_tickets.insert_one(ticket)

    admins = await queue_staff("in_app")
    notify_later([a["id"] for a in admins], "ticket", f"New support ticket: {body.subject}", body.description[:200],
                 link=f"/network?section=support-tickets&ticket={ticket_id}", actor=current_user)

    # Notify in background (don't block the response)
    async def _notify():
        recipients = await _get_ticket_recipients(ticket)
        html = _ticket_email_html(ticket_id, body.subject, "New ticket created", body.description, current_user.get("name", "User"))
        await _send_ticket_email(ticket_id, f"[Clara Support] New: {body.subject}", html, recipients)
    asyncio.create_task(_notify())

    return {"id": ticket_id, "status": "open"}


@support_router.get("")
async def list_tickets(current_user: dict = Depends(get_current_user)):
    """List tickets. Network/system admins see all, users see their own."""
    if NX.enabled():
        res = await NX.as_customer(current_user, None, "GET", "/tickets")
        return {"tickets": [_nx_ticket(t, current_user) for t in res.get("tickets", [])]}
    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    query = {} if is_admin else {"user_id": current_user.get("id", "")}
    tickets = await db.support_tickets.find(
        query,
        {"_id": 0, "messages": 0, "diagnostics.trail": 0}
    ).sort("updated_at", -1).to_list(200)
    return {"tickets": tickets}


@support_router.get("/counts")
async def ticket_counts(current_user: dict = Depends(get_current_user)):
    """Get open ticket counts for badge display."""
    if NX.enabled():
        try:
            res = await NX.as_customer(current_user, None, "GET", "/tickets", timeout=8)
        except HTTPException:
            return {"open": 0, "unread": 0}
        ts = res.get("tickets", [])
        return {"open": sum(1 for t in ts if t.get("status") == "open"), "unread": sum(1 for t in ts if t.get("unread"))}
    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    user_id = current_user.get("id", "")

    if is_admin:
        # Admin: count all open tickets
        open_count = await db.support_tickets.count_documents({"status": "open"})
        unread_count = await db.support_tickets.count_documents({"has_unread_admin": True})
    else:
        # User: count their own open tickets
        open_count = await db.support_tickets.count_documents({"user_id": user_id, "status": "open"})
        unread_count = await db.support_tickets.count_documents({"user_id": user_id, "has_unread_user": True})

    return {"open": open_count, "unread": unread_count}


@support_router.get("/user-updates")
async def user_ticket_updates(current_user: dict = Depends(get_current_user)):
    """Check if user has any unread ticket updates (for login popup)."""
    if NX.enabled():
        try:
            res = await NX.as_customer(current_user, None, "GET", "/tickets", timeout=8)
        except HTTPException:
            return {"has_updates": False, "tickets": []}
        upd = [_nx_ticket(t, current_user) for t in res.get("tickets", []) if t.get("unread")][:10]
        return {"has_updates": bool(upd), "tickets": [{k: t[k] for k in ("id", "subject", "status", "updated_at")} for t in upd]}
    user_id = current_user.get("id", "")
    updated_tickets = await db.support_tickets.find(
        {"user_id": user_id, "has_unread_user": True},
        {"_id": 0, "id": 1, "subject": 1, "status": 1, "updated_at": 1}
    ).to_list(10)
    return {"has_updates": len(updated_tickets) > 0, "tickets": updated_tickets}


@support_router.get("/{ticket_id}")
async def get_ticket(ticket_id: str, current_user: dict = Depends(get_current_user)):
    """Get full ticket with messages."""
    if NX.enabled():
        return _nx_ticket(await NX.as_customer(current_user, None, "GET", f"/tickets/{ticket_id}"), current_user)
    ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    if not is_admin and ticket.get("user_id") != current_user.get("id"):
        raise HTTPException(status_code=403, detail="Access denied")

    # Mark as read
    if is_admin:
        await db.support_tickets.update_one({"id": ticket_id}, {"$set": {"has_unread_admin": False}})
    else:
        await db.support_tickets.update_one({"id": ticket_id}, {"$set": {"has_unread_user": False}})

    return ticket


@support_router.put("/{ticket_id}/status")
async def update_ticket_status(ticket_id: str, body: UpdateStatusBody, current_user: dict = Depends(get_current_user)):
    """Update ticket status. Only admins can change status."""
    if NX.enabled():
        if body.status == "solved":   # the customer may say it's solved; everything else happens in Noxdock
            await NX.as_customer(current_user, None, "POST", f"/tickets/{ticket_id}/solved")
            return {"status": "solved"}
        raise HTTPException(status_code=409, detail="Koodh Support tickets are handled in Noxdock")
    if body.status not in VALID_STATUSES:
        raise HTTPException(status_code=400, detail=f"Invalid status. Must be one of: {VALID_STATUSES}")

    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    if not is_admin:
        raise HTTPException(status_code=403, detail="Only admins can change ticket status")

    ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    status_labels = {"open": "Open", "searching": "Searching for a solution", "solved": "Solution found", "closed": "Closed"}

    # Add system message about status change
    system_msg = {
        "id": str(uuid.uuid4())[:8],
        "sender_id": current_user.get("id", ""),
        "sender_name": current_user.get("name", ""),
        "sender_role": "admin",
        "text": f"Status changed to: {status_labels.get(body.status, body.status)}",
        "is_system": True,
        "attachments": [],
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    await db.support_tickets.update_one(
        {"id": ticket_id},
        {
            "$set": {
                "status": body.status,
                "has_unread_user": True,
                "updated_at": datetime.now(timezone.utc).isoformat(),
            },
            "$push": {"messages": system_msg}
        }
    )
    notify_later([ticket.get("user_id")], "ticket", f"{ticket['subject']}: {status_labels.get(body.status, body.status)}",
                 f"{current_user.get('name', 'Support')} changed the status.", link=f"/support/{ticket_id}",
                 actor=current_user, severity="success" if body.status == "solved" else "info")

    # Notify in background (don't block the response)
    async def _notify():
        recipients = await _get_ticket_recipients(ticket)
        html = _ticket_email_html(ticket_id, ticket["subject"], "Status updated", status_labels.get(body.status, body.status), current_user.get("name", "Admin"))
        await _send_ticket_email(ticket_id, f"[Clara Support] Status: {status_labels.get(body.status, body.status)} — {ticket['subject']}", html, recipients)
    asyncio.create_task(_notify())

    return {"status": body.status}


@support_router.put("/{ticket_id}/assign")
async def assign_ticket(ticket_id: str, body: AssignBody, current_user: dict = Depends(get_current_user)):
    """Put a ticket on a Koodh Support colleague's name (or on your own, or on nobody)."""
    if not current_user.get("is_support_staff"):
        raise HTTPException(status_code=403, detail="Koodh Support Staff only")
    ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0, "id": 1, "subject": 1, "assigned_to": 1, "status": 1})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")
    target = None
    if body.user_id:
        target = await db.users.find_one(
            {"id": body.user_id, "is_support_staff": True, "is_blocked": {"$ne": True}},
            {"_id": 0, "id": 1, "name": 1},
        )
        if not target:
            raise HTTPException(status_code=400, detail="Tickets can only go to Koodh Support colleagues")
    now = datetime.now(timezone.utc).isoformat()
    await db.support_tickets.update_one({"id": ticket_id}, {"$set": {
        "assigned_to": target["id"] if target else None,
        "assigned_to_name": target.get("name", "") if target else None,
        "assigned_by": current_user.get("id"),
        "assigned_at": now if target else None,
    }})
    # Taking a ticket on puts it in progress.
    if target and ticket.get("status") == "open":
        await update_ticket_status(ticket_id, UpdateStatusBody(status="searching"), current_user)
    if target and target["id"] != current_user.get("id") and target["id"] != ticket.get("assigned_to"):
        notify_later([target["id"]], "ticket", f"{current_user.get('name', 'A colleague')} gave you “{ticket['subject']}”", "",
                     link=f"/network?section=support-tickets&ticket={ticket_id}", actor=current_user)
    return {"id": ticket_id, "assigned_to": target["id"] if target else None,
            "assigned_to_name": target.get("name", "") if target else None}


@support_router.post("/{ticket_id}/messages")
async def add_message(ticket_id: str, body: AddMessageBody, current_user: dict = Depends(get_current_user)):
    """Add a message to a ticket."""
    if NX.enabled():
        files = [{"id": a.get("id")} for a in (body.attachments or []) if isinstance(a, dict) and a.get("nx") and a.get("id")]
        m = await NX.as_customer(current_user, None, "POST", f"/tickets/{ticket_id}/messages", json_body={"text": body.text, "attachments": files})
        return {"message_id": m["id"]}
    ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    if not is_admin and ticket.get("user_id") != current_user.get("id"):
        raise HTTPException(status_code=403, detail="Access denied")

    sender_role = "admin" if is_admin else "user"
    message = {
        "id": str(uuid.uuid4())[:8],
        "sender_id": current_user.get("id", ""),
        "sender_name": current_user.get("name", ""),
        "sender_role": sender_role,
        "text": body.text,
        "attachments": body.attachments or [],
        "created_at": datetime.now(timezone.utc).isoformat(),
    }

    update_fields = {"updated_at": datetime.now(timezone.utc).isoformat()}
    if sender_role == "admin":
        update_fields["has_unread_user"] = True
        update_fields["has_unread_admin"] = False
    else:
        update_fields["has_unread_admin"] = True
        update_fields["has_unread_user"] = False

    await db.support_tickets.update_one(
        {"id": ticket_id},
        {"$set": update_fields, "$push": {"messages": message}}
    )
    if sender_role == "admin":
        notify_later([ticket.get("user_id")], "ticket", f"Reply on “{ticket['subject']}”", body.text[:200],
                     link=f"/support/{ticket_id}", actor=current_user)
    else:
        admins = await queue_staff("in_app")
        notify_later([a["id"] for a in admins], "ticket", f"{current_user.get('name', 'A user')} replied on “{ticket['subject']}”",
                     body.text[:200], link=f"/network?section=support-tickets&ticket={ticket_id}", actor=current_user)

    # Notify in background (don't block the response)
    async def _notify():
        recipients = await _get_ticket_recipients(ticket)
        recipients = [r for r in recipients if r != current_user.get("email", "")]
        html = _ticket_email_html(ticket_id, ticket["subject"], "New message", body.text[:200], current_user.get("name", ""))
        await _send_ticket_email(ticket_id, f"[Clara Support] Reply: {ticket['subject']}", html, recipients)
    asyncio.create_task(_notify())

    return {"message_id": message["id"]}


@support_router.post("/{ticket_id}/messages/attachment")
async def upload_attachment(
    ticket_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user)
):
    """Upload an image/screenshot attachment to S3 and return its URL."""
    if NX.enabled():
        return await _nx_upload(file, current_user, 5 * 1024 * 1024)
    ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0, "user_id": 1})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    if not is_admin and ticket.get("user_id") != current_user.get("id"):
        raise HTTPException(status_code=403, detail="Access denied")

    content = await file.read()
    if len(content) > 5 * 1024 * 1024:  # 5MB limit
        raise HTTPException(status_code=413, detail="File too large (max 5MB)")

    content_type = file.content_type or "image/png"
    filename = file.filename or "attachment.png"

    try:
        result = await asyncio.to_thread(s3_upload_file, content, filename, content_type, "tickets")
        storage_path = result["storage_path"]
        url = f"/api/support-tickets/files/{storage_path}"
    except Exception as e:
        logger.error(f"S3 upload failed: {e}")
        raise HTTPException(status_code=500, detail="File upload failed")

    attachment = {
        "id": str(uuid.uuid4())[:8],
        "filename": filename,
        "content_type": content_type,
        "storage_path": storage_path,
        "url": url,
        "size": len(content),
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }

    return {"attachment": attachment}


@support_router.post("/{ticket_id}/recording")
async def upload_recording(
    ticket_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user)
):
    """Upload a screen recording to S3."""
    if NX.enabled():
        return await _nx_upload(file, current_user, 50 * 1024 * 1024)
    ticket = await db.support_tickets.find_one({"id": ticket_id}, {"_id": 0, "user_id": 1})
    if not ticket:
        raise HTTPException(status_code=404, detail="Ticket not found")

    is_admin = current_user.get("is_system_admin") or current_user.get("is_network_admin")
    if not is_admin and ticket.get("user_id") != current_user.get("id"):
        raise HTTPException(status_code=403, detail="Access denied")

    content = await file.read()
    if len(content) > 50 * 1024 * 1024:  # 50MB limit
        raise HTTPException(status_code=413, detail="Recording too large (max 50MB)")

    content_type = file.content_type or "video/webm"
    filename = file.filename or "recording.webm"

    try:
        result = await asyncio.to_thread(s3_upload_file, content, filename, content_type, "recordings")
        storage_path = result["storage_path"]
        url = f"/api/support-tickets/files/{storage_path}"
    except Exception as e:
        logger.error(f"S3 upload failed: {e}")
        raise HTTPException(status_code=500, detail="Recording upload failed")

    attachment = {
        "id": str(uuid.uuid4())[:8],
        "filename": filename,
        "content_type": content_type,
        "storage_path": storage_path,
        "url": url,
        "size": len(content),
        "is_recording": True,
        "uploaded_at": datetime.now(timezone.utc).isoformat(),
    }

    return {"attachment": attachment}


TICKET_FILE_PREFIXES = ("clara-radio/tickets/", "clara-radio/recordings/")
_SAFE_PATH = re.compile(r"^[A-Za-z0-9/_.-]+$")


@support_router.get("/files/{storage_path:path}")
async def serve_file(storage_path: str, request: Request, auth: Optional[str] = Query(None)):
    """Serve a ticket attachment or recording. The token may come as ?auth=
    for <img>/<video> tags; it gets the same checks as any API call. Only
    files that belong to a ticket can be read, and only by the ticket's
    owner or a network admin."""
    from services.auth import validate_query_token
    header = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    viewer = await validate_query_token(auth or header)

    if (
        not storage_path.startswith(TICKET_FILE_PREFIXES)
        or ".." in storage_path
        or not _SAFE_PATH.match(storage_path)
    ):
        raise HTTPException(status_code=404, detail="File not found")

    query = {"messages.attachments.storage_path": storage_path}
    if not (viewer.get("is_network_admin") or viewer.get("is_system_admin")):
        query["user_id"] = viewer["id"]
    if not await db.support_tickets.find_one(query, {"_id": 0, "id": 1}):
        raise HTTPException(status_code=403, detail="Access denied")

    try:
        data, content_type = await asyncio.to_thread(s3_get_object, storage_path)
        return Response(content=data, media_type=content_type)
    except Exception as e:
        logger.error(f"S3 download failed for {storage_path}: {e}")
        raise HTTPException(status_code=404, detail="File not found")



class WrapItem(BaseModel):
    id: str
    status: str = "solved"  # solved or closed


class WrapUpBody(BaseModel):
    items: List[WrapItem]
    message: Optional[str] = None  # one closing note sent on every ticket


@support_router.post("/wrap-up")
async def wrap_up(body: WrapUpBody, current_user: dict = Depends(get_current_user)):
    """Close several of your tickets at once, optionally with a closing note."""
    if not current_user.get("is_support_staff"):
        raise HTTPException(status_code=403, detail="Koodh Support Staff only")
    done, skipped = [], []
    for item in body.items[:50]:
        if item.status not in ("solved", "closed"):
            skipped.append({"id": item.id, "reason": "Unknown status"})
            continue
        t = await db.support_tickets.find_one({"id": item.id}, {"_id": 0, "id": 1, "assigned_to": 1, "status": 1})
        if not t or t.get("assigned_to") != current_user["id"]:
            skipped.append({"id": item.id, "reason": "Not on your name"})
            continue
        if body.message and body.message.strip():
            await add_message(item.id, AddMessageBody(text=body.message.strip()[:4000]), current_user)
        await update_ticket_status(item.id, UpdateStatusBody(status=item.status), current_user)
        done.append(item.id)
    return {"done": done, "skipped": skipped}
