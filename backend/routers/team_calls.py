"""REST side of internal team calls: ICE servers and call history."""
import asyncio

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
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
