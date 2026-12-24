"""The connection between Clara Frames Studio and the Video Endpoints.

  * ``/api/video-link/keys``  — editors make and remove connection keys
  * ``/api/video-link/...``   — the studio, with ``Authorization: Bearer <key>``: list the
    endpoints of the site, make one, and send live video to one
  * ``/api/videos/watch/...`` — the public player and the live video itself
"""
import hashlib
import re
import secrets
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request
from fastapi.responses import FileResponse, HTMLResponse, Response
from pydantic import BaseModel, Field

from database import ROOT_DIR, db
from services import live_video
from services.auth import require_editor_or_admin
from services.main_site_context import get_required_main_site_id
from services.video_embed import serialize_video

video_link_router = APIRouter(prefix="/video-link", tags=["Video Endpoints (Clara Frames)"])
watch_router = APIRouter(prefix="/videos/watch", tags=["Video Endpoints (public)"])


def _hash(key: str) -> str:
    return hashlib.sha256(key.encode()).hexdigest()


# ── Connection keys (people) ─────────────────────────────────────────────
class KeyCreate(BaseModel):
    name: str = Field("Clara Frames Studio", max_length=80)


@video_link_router.get("/keys")
async def list_keys(request: Request, current_user: dict = Depends(require_editor_or_admin)):
    site_id = await get_required_main_site_id(request)
    return await db.video_link_keys.find({"main_site_id": site_id}, {"_id": 0, "key_hash": 0}).sort("created_at", -1).to_list(100)


@video_link_router.post("/keys", status_code=201)
async def create_key(payload: KeyCreate, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    """The key itself is in this answer only, Clara keeps just its hash."""
    site_id = await get_required_main_site_id(request)
    key = f"clv_{secrets.token_urlsafe(32)}"
    doc = {"id": str(uuid4()), "name": payload.name.strip() or "Clara Frames Studio", "main_site_id": site_id,
           "key_hash": _hash(key), "created_by": current_user.get("id"),
           "created_at": datetime.now(timezone.utc).isoformat(), "last_used": None}
    await db.video_link_keys.insert_one(dict(doc))
    doc.pop("key_hash")
    return {**doc, "key": key}


@video_link_router.delete("/keys/{key_id}", status_code=204)
async def delete_key(key_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    site_id = await get_required_main_site_id(request)
    if not (await db.video_link_keys.delete_one({"id": key_id, "main_site_id": site_id})).deleted_count:
        raise HTTPException(status_code=404, detail="Key not found")


# ── The studio ───────────────────────────────────────────────────────────
async def studio_site(authorization: str = Header("")) -> dict:
    """The site that the connection key belongs to."""
    key = authorization.removeprefix("Bearer ").strip()
    doc = await db.video_link_keys.find_one({"key_hash": _hash(key)}, {"_id": 0}) if key else None
    site = await db.main_sites.find_one({"id": doc["main_site_id"]}, {"_id": 0, "id": 1, "name": 1}) if doc else None
    if not site:
        raise HTTPException(status_code=401, detail="Clara does not know this connection key")
    now = datetime.now(timezone.utc)
    if not doc.get("last_used") or now - datetime.fromisoformat(doc["last_used"]) > timedelta(hours=1):
        await db.video_link_keys.update_one({"id": doc["id"]}, {"$set": {"last_used": now.isoformat()}})
    return site


async def studio_endpoint(endpoint_id: str, site: dict = Depends(studio_site)) -> dict:
    item = await db.video_endpoints.find_one({"id": endpoint_id, "main_site_id": site["id"]}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="This video endpoint no longer exists in Clara")
    return item


def _for_studio(item: dict) -> dict:
    out = serialize_video(item)
    return {k: out.get(k) for k in ("id", "name", "type", "platform", "is_live")}


@video_link_router.get("")
async def studio_overview(site: dict = Depends(studio_site)):
    found = db.video_endpoints.find({"main_site_id": site["id"]}, {"_id": 0}).sort("name", 1)
    return {"site": site, "endpoints": [_for_studio(d) async for d in found]}


class EndpointCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)


@video_link_router.post("/endpoints", status_code=201)
async def studio_create_endpoint(payload: EndpointCreate, site: dict = Depends(studio_site)):
    now = datetime.now(timezone.utc).isoformat()
    doc = {"id": str(uuid4()), "name": payload.name.strip() or "Live", "description": "", "type": "show",
           "embed_code": None, "uploaded_url": None, "uploaded_key": None, "poster_url": None, "live_input": True,
           "tags": [], "main_site_id": site["id"], "team_id": None, "created_at": now, "updated_at": now,
           "created_by": "clara-frames"}
    await db.video_endpoints.insert_one(dict(doc))
    return _for_studio(doc)


@video_link_router.put("/endpoints/{endpoint_id}/pieces/{run}/{number}", status_code=204)
async def studio_add_piece(
    request: Request,
    run: str = Path(max_length=64),
    number: int = Path(ge=0),
    source: str = Query(min_length=1, max_length=64),
    seconds: float = Query(gt=0, le=30),
    item: dict = Depends(studio_endpoint),
):
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > live_video.MAX_PIECE_BYTES:
            raise HTTPException(status_code=413, detail="This piece of video is too large")
    # MPEG-TS is made of packets of 188 bytes that start with 0x47.
    if not data or len(data) % 188 or any(data[i] != 0x47 for i in range(0, min(len(data), 1880), 188)):
        raise HTTPException(status_code=400, detail="This is not live video")
    try:
        await live_video.add_piece(item, source, run, number, seconds, bytes(data))
    except live_video.Busy:
        raise HTTPException(status_code=409, detail="Another studio is broadcasting to this video endpoint") from None


@video_link_router.post("/endpoints/{endpoint_id}/stop", status_code=204)
async def studio_stop(source: str = Query(min_length=1, max_length=64), item: dict = Depends(studio_endpoint)):
    await live_video.end(item, source)


# ── Viewers ──────────────────────────────────────────────────────────────
# A Chromecast fetches the live video itself, from a page of Google.
ANY_SITE = {"Access-Control-Allow-Origin": "*"}


@watch_router.get("/hls.js")
async def player_script():
    return FileResponse(ROOT_DIR / "static" / "hls.light.min.js", media_type="text/javascript")


async def _watched(video_id: str) -> dict:
    item = await db.video_endpoints.find_one({"id": video_id}, {"_id": 0, "id": 1, "name": 1, "poster_url": 1, "live": 1})
    if not item:
        raise HTTPException(status_code=404, detail="Video endpoint not found")
    return item


@watch_router.get("/{video_id}", response_class=HTMLResponse)
async def player(video_id: str):
    page, csp = live_video.player_page(await _watched(video_id))
    return HTMLResponse(page, headers={"Content-Security-Policy": csp, "Referrer-Policy": "no-referrer"})


@watch_router.get("/{video_id}/live.m3u8")
async def live_playlist(video_id: str):
    text = live_video.playlist(await _watched(video_id))
    if text is None:
        raise HTTPException(status_code=404, detail="Not live")
    return Response(text, media_type="application/vnd.apple.mpegurl", headers=ANY_SITE)


@watch_router.get("/{video_id}/{file}")
async def live_piece(video_id: str, file: str):
    if not re.fullmatch(r"[\w-]{1,64}", video_id) or not re.fullmatch(r"\d+-[0-9a-f]{8}\.ts", file):
        raise HTTPException(status_code=404, detail="Not found")
    path = live_video.piece_path(video_id, file)
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Not found")
    return FileResponse(path, media_type="video/mp2t", headers=ANY_SITE)
