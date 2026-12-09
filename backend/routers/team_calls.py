"""REST side of internal team calls: ICE servers and call history."""
import asyncio

from datetime import datetime, timedelta, timezone
from typing import List, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field
from fastapi.responses import Response

from database import db

from services import team_calls
from services.auth import get_current_user
from services.main_site_context import get_main_site_id_from_header

team_calls_router = APIRouter(prefix="/team-calls", tags=["Team calls"])


@team_calls_router.get("/ice")
async def get_ice_servers(current_user: dict = Depends(get_current_user)):
    return {"ice_servers": team_calls.ice_servers(), "ring_seconds": team_calls.RING_SECONDS, "max_participants": team_calls.MAX_PARTICIPANTS}


@team_calls_router.get("/history")
async def get_history(request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id:
        raise HTTPException(status_code=400, detail="Open a site first")
    if not await team_calls.can_use_site(current_user, main_site_id):
        raise HTTPException(status_code=403, detail="No access to this site")
    return {"calls": await team_calls.history(current_user["id"], main_site_id)}


@team_calls_router.get("/availability")
async def get_availability(user_ids: str = "", current_user: dict = Depends(get_current_user)):
    """online / away / dnd / offline per colleague, for the call buttons."""
    ids = [u for u in user_ids.split(",") if u][:20]
    detail = await team_calls.availability_details(ids, current_user["id"])
    return {
        "status": {u: d["status"] for u, d in detail.items()},
        "since": {u: d.get("since") for u, d in detail.items()},
        "callable": {u: d.get("callable", False) for u, d in detail.items()},
        "with": {u: d["with"] for u, d in detail.items() if d.get("with")},
    }


MAX_RECORDING_BYTES = 500 * 1024 * 1024


async def _call_for_participant(call_id: str, user: dict) -> dict:
    call = await db.team_calls.find_one({"id": call_id}, {"_id": 0})
    if not call or user["id"] not in (call.get("participants") or []):
        raise HTTPException(status_code=404, detail="Call not found")
    return call


@team_calls_router.post("/{call_id}/recording")
async def upload_recording(call_id: str, file: UploadFile = File(...), seconds: int = Form(None),
                           current_user: dict = Depends(get_current_user)):
    """A recording made in the browser during the call; kept private to the people in the call."""
    from services.object_storage import upload_file
    await _call_for_participant(call_id, current_user)
    content_type = (file.content_type or "").split(";")[0]
    if content_type not in ("video/webm", "audio/webm", "video/mp4", "audio/mp4", "audio/ogg"):
        raise HTTPException(status_code=400, detail="Unsupported recording format")
    data = await file.read()
    if not data or len(data) > MAX_RECORDING_BYTES:
        raise HTTPException(status_code=400, detail="Recording is empty or too large")
    ext = "mp4" if content_type.endswith("mp4") else ("ogg" if content_type.endswith("ogg") else "webm")
    stored = await asyncio.to_thread(upload_file, data, f"call-{call_id}.{ext}", content_type, "call-recordings")
    return await team_calls.add_recording(call_id, current_user, stored["storage_path"], content_type, len(data), seconds)


# ── Keeping recordings: after 30 days whoever made one decides to keep or delete it ──

REVIEW_DAYS = 30


def _now():
    return datetime.now(timezone.utc)


def _due(rec: dict, now: datetime) -> bool:
    """A recording asks for a decision once it's 30 days old, and again 30 days after it was kept."""
    when = rec.get("review_after") or rec.get("at")
    try:
        t = datetime.fromisoformat(str(when).replace("Z", "+00:00"))
    except ValueError:
        return False
    if t.tzinfo is None:
        t = t.replace(tzinfo=timezone.utc)
    return t + (timedelta(0) if rec.get("review_after") else timedelta(days=REVIEW_DAYS)) <= now


@team_calls_router.get("/recordings/review")
async def recordings_to_review(current_user: dict = Depends(get_current_user)):
    """Your own recordings that are 30 days old (or were kept 30 days ago): keep or delete them."""
    uid = current_user["id"]
    now = _now()
    out = []
    async for call in db.team_calls.find({"recordings.by": uid}, {"_id": 0, "id": 1, "recordings": 1, "participants": 1, "video": 1, "started_at": 1, "main_site_id": 1}):
        names = []
        for p in (call.get("participants") or [])[:6]:
            if p == uid:
                continue
            u = await db.users.find_one({"id": p}, {"_id": 0, "name": 1})
            if u and u.get("name"):
                names.append(u["name"])
        for rec in call.get("recordings") or []:
            if rec.get("by") != uid or not _due(rec, now):
                continue
            out.append({"call_id": call["id"], "id": rec["id"], "at": rec.get("at"), "seconds": rec.get("seconds"), "size": rec.get("size"),
                        "video": rec.get("video"), "with": names, "kept_before": bool(rec.get("review_after"))})
    out.sort(key=lambda r: r.get("at") or "")
    return {"recordings": out, "days": REVIEW_DAYS}


class RecordingDecision(BaseModel):
    call_id: str = Field(max_length=64)
    id: str = Field(max_length=32)
    action: Literal["keep", "delete"]


class RecordingDecisions(BaseModel):
    decisions: List[RecordingDecision] = Field(max_length=500)


async def _delete_recording(call_id: str, rec: dict):
    from services.object_storage import delete_object
    try:
        await asyncio.to_thread(delete_object, rec["storage_path"])
    except Exception:
        # Storage may already be gone; the call should still forget it.
        pass
    await db.team_calls.update_one({"id": call_id}, {"$pull": {"recordings": {"id": rec["id"]}}})
    await db.chat_messages.update_many({"kind": "call", "call.id": call_id}, {"$pull": {"call.recordings": {"id": rec["id"]}}})


@team_calls_router.post("/recordings/review")
async def decide_recordings(data: RecordingDecisions, current_user: dict = Depends(get_current_user)):
    """Keep (asked again in 30 days) or delete for good. Only for recordings you made yourself."""
    uid = current_user["id"]
    kept = deleted = 0
    next_review = (_now() + timedelta(days=REVIEW_DAYS)).isoformat()
    for d in data.decisions:
        call = await db.team_calls.find_one({"id": d.call_id}, {"_id": 0, "recordings": 1})
        rec = next((r for r in (call or {}).get("recordings") or [] if r.get("id") == d.id), None)
        if not rec or rec.get("by") != uid:
            continue
        if d.action == "delete":
            await _delete_recording(d.call_id, rec)
            deleted += 1
        else:
            await db.team_calls.update_one({"id": d.call_id, "recordings.id": d.id},
                                           {"$set": {"recordings.$.review_after": next_review, "recordings.$.kept_at": _now().isoformat()}})
            kept += 1
    return {"kept": kept, "deleted": deleted}


@team_calls_router.delete("/{call_id}/recordings/{rec_id}")
async def delete_recording(call_id: str, rec_id: str, current_user: dict = Depends(get_current_user)):
    """Delete one of your own recordings now."""
    call = await _call_for_participant(call_id, current_user)
    rec = next((r for r in call.get("recordings") or [] if r["id"] == rec_id), None)
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found")
    if rec.get("by") != current_user["id"]:
        raise HTTPException(status_code=403, detail="Only the person who made the recording can delete it.")
    await _delete_recording(call_id, rec)
    return {"ok": True}


@team_calls_router.get("/{call_id}/recordings/{rec_id}")
async def get_recording(call_id: str, rec_id: str, current_user: dict = Depends(get_current_user)):
    from services.object_storage import get_object
    call = await _call_for_participant(call_id, current_user)
    rec = next((r for r in call.get("recordings") or [] if r["id"] == rec_id), None)
    if not rec:
        raise HTTPException(status_code=404, detail="Recording not found")
    data, ctype = await asyncio.to_thread(get_object, rec["storage_path"])
    return Response(content=data, media_type=rec.get("content_type") or ctype,
                    headers={"Cache-Control": "private, max-age=3600", "Content-Disposition": f'inline; filename="call-{call_id}"'})
