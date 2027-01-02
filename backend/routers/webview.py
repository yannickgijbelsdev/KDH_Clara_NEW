"""Clara Webview: the pages in Clara, and the public part the websites use.

Connecting and removing a website is for Koodh (network admins); changing it is
for everybody with the `webview` right on that main site.
See services/webview.py for how it works.
"""
import hashlib
import json
import secrets
from typing import Optional
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from database import db
from services import webview
from services.audit import log_action
from services.auth import decode_token, get_current_user, require_network_admin
from services.main_site_context import get_required_main_site_id
from services.permissions import check_permission, has_permission, permissions_on_site
from services.public_url import public_base
from services.s3_storage import is_s3_configured, upload_file_to_s3

webview_router = APIRouter(prefix="/webview", tags=["Webview"])
public_webview_router = APIRouter(prefix="/public/webview", tags=["Webview (public)"])

MAX_PICTURE = 20 * 1024 * 1024
MAX_BODY = 1024 * 1024
# Asked again on every page, so a visitor never sees old texts after Publish; mostly answered with "not changed".
CACHE = "public, max-age=0, stale-if-error=604800"


class Website(BaseModel):
    name: str
    url: str


class WebsiteUpdate(BaseModel):
    name: Optional[str] = None
    url: Optional[str] = None


async def _site(request: Request, user: dict, site_id: str, action: str = "view") -> dict:
    await check_permission(request, user, "webview", action)
    main_site_id = await get_required_main_site_id(request)
    site = await db.webview_sites.find_one({"id": site_id, "main_site_id": main_site_id}, {"_id": 0})
    if not site:
        raise HTTPException(status_code=404, detail="Website not found")
    return site


def _name(name: str) -> str:
    name = (name or "").strip()[:80]
    if not name:
        raise HTTPException(status_code=400, detail="Give the website a name")
    return name


async def _summary(site: dict, request: Request) -> dict:
    return {**{k: site.get(k) for k in ("id", "name", "url", "origin", "key", "version", "published_at", "published_by", "seen_at")},
            "drafts": await db.webview_fields.count_documents({"site_id": site["id"], "draft": {"$exists": True}}),
            "fields": await db.webview_fields.count_documents({"site_id": site["id"]}),
            "script_url": f"{public_base(request)}/api/public/webview/{site['key']}.js",
            "json_url": f"{public_base(request)}/api/public/webview/{site['key']}.json"}


async def _log(action: str, site: dict, user: dict, details: dict = None):
    await log_action(action=action, category="content", user_id=user["id"], user_name=user.get("name"), user_email=user.get("email"),
                     main_site_id=site["main_site_id"], target_type="webview", target_id=site["id"], target_name=site["name"],
                     details=details)


# ── In Clara ─────────────────────────────────────────────────────────────

@webview_router.get("/sites")
async def list_websites(request: Request, user: dict = Depends(get_current_user)):
    await check_permission(request, user, "webview", "view")
    main_site_id = await get_required_main_site_id(request)
    sites = await db.webview_sites.find({"main_site_id": main_site_id}, {"_id": 0}).sort("name", 1).to_list(100)
    return [await _summary(s, request) for s in sites]


@webview_router.post("/sites", status_code=201)
async def connect_website(data: Website, request: Request, user: dict = Depends(require_network_admin)):
    main_site_id = await get_required_main_site_id(request)
    url, origin = webview.website_address(data.url)
    site = {"id": str(uuid4()), "main_site_id": main_site_id, "name": _name(data.name), "url": url, "origin": origin,
            "key": secrets.token_urlsafe(12), "version": 0, "live": [], "created_at": webview.now(), "created_by": user["id"]}
    await db.webview_sites.insert_one(dict(site))
    await _log(f"Connected website: {site['name']}", site, user, {"url": url})
    return await _summary(site, request)


@webview_router.put("/sites/{site_id}")
async def change_website(site_id: str, data: WebsiteUpdate, request: Request, user: dict = Depends(require_network_admin)):
    site = await _site(request, user, site_id)
    changes = {}
    if data.name is not None:
        changes["name"] = _name(data.name)
    if data.url is not None:
        changes["url"], changes["origin"] = webview.website_address(data.url)
    if changes:
        await db.webview_sites.update_one({"id": site_id}, {"$set": changes})
    return await _summary({**site, **changes}, request)


@webview_router.delete("/sites/{site_id}", status_code=204)
async def remove_website(site_id: str, request: Request, user: dict = Depends(require_network_admin)):
    """The website itself stays; it shows its own texts again."""
    site = await _site(request, user, site_id)
    for name in ("webview_fields", "webview_versions", "webview_sessions"):
        await db[name].delete_many({"site_id": site_id})
    await db.webview_sites.delete_one({"id": site_id})
    await _log(f"Removed website: {site['name']}", site, user)


@webview_router.post("/sites/{site_id}/open")
async def open_website(site_id: str, request: Request, user: dict = Depends(get_current_user)):
    """The address that opens the website with the editor."""
    site = await _site(request, user, site_id, "edit")
    session_id = decode_token(request.headers["Authorization"].split(" ", 1)[1])["session_id"]
    return {"url": f"{site['url']}#clara-edit={await webview.start_session(site, user, session_id)}"}


@webview_router.get("/sites/{site_id}/changes")
async def changes(site_id: str, request: Request, user: dict = Depends(get_current_user)):
    site = await _site(request, user, site_id)
    live = {v["key"]: v["value"] for v in site.get("live") or []}
    versions = await db.webview_versions.find({"site_id": site_id}, {"_id": 0, "values": 0, "main_site_id": 0}).sort("number", -1).to_list(webview.MAX_VERSIONS)
    return {"site": await _summary(site, request), "versions": versions,
            "drafts": [{**d, "live": live.get(d["key"])} for d in await webview.drafts(site_id)]}


@webview_router.delete("/sites/{site_id}/drafts")
async def discard(site_id: str, request: Request, key: Optional[str] = None, user: dict = Depends(get_current_user)):
    """One change, or all of them, away."""
    await _site(request, user, site_id, "edit")
    which = {"site_id": site_id, "draft": {"$exists": True}, **({"key": key} if key else {})}
    done = await db.webview_fields.update_many(which, {"$unset": {"draft": "", "draft_at": "", "draft_by": ""}})
    return {"discarded": done.modified_count}


@webview_router.post("/sites/{site_id}/publish")
async def publish(site_id: str, request: Request, user: dict = Depends(get_current_user)):
    site = await _site(request, user, site_id, "edit")
    version = await webview.publish(site, user)
    await _log(f"Published website: {site['name']}", site, user, {"changed": version["changed"]})
    return version


@webview_router.post("/sites/{site_id}/restore/{number}")
async def restore(site_id: str, number: int, request: Request, user: dict = Depends(get_current_user)):
    site = await _site(request, user, site_id, "edit")
    version = await webview.restore(site, user, number)
    await _log(f"Restored website: {site['name']}", site, user, {"version": number})
    return version


# ── On the website ───────────────────────────────────────────────────────

async def _by_key(key: str) -> dict:
    site = await db.webview_sites.find_one({"key": key}, {"_id": 0})
    if not site:
        raise HTTPException(status_code=404, detail="Website not found")
    return site


def _public(request: Request, text: str, kind: str, **headers) -> Response:
    tag = f'"{hashlib.sha256(text.encode()).hexdigest()[:24]}"'
    headers = {"Cache-Control": CACHE, "ETag": tag, **headers}
    if tag in request.headers.get("if-none-match", ""):  # a proxy may have made it W/"…"
        return Response(status_code=304, headers=headers)
    return Response(text, media_type=kind, headers=headers)


@public_webview_router.get("/editor.js")
async def editor_script(request: Request):
    return _public(request, webview.editor_script(), "text/javascript")


@public_webview_router.get("/{key}.js")
async def website_script(key: str, request: Request):
    return _public(request, webview.website_script(await _by_key(key), public_base(request)), "text/javascript")


@public_webview_router.get("/{key}.json")
async def website_values(key: str, request: Request):
    """The published values, for a website that builds its pages on the server."""
    site = await _by_key(key)
    return _public(request, json.dumps({"version": site.get("version") or 0,
                                        "values": {v["key"]: {"type": v["type"], **v["value"]} for v in site.get("live") or []}}),
                   "application/json", **{"Access-Control-Allow-Origin": "*"})


# The editor runs on the customer's website, another origin. It sends plain text
# bodies with its token inside: no cookies and no preflight, and the answer is
# readable only for the website the token belongs to.

def _answer(data, origin: str, status: int = 200) -> JSONResponse:
    return JSONResponse(data, status_code=status, headers={"Access-Control-Allow-Origin": origin or "null", "Vary": "Origin"})


async def _state(site: dict, user: dict) -> dict:
    rights = await permissions_on_site(user, site["main_site_id"])
    return {"name": site["name"], "user": user.get("name"), "can_upload": is_s3_configured() and has_permission(rights, "webview", "edit"),
            "version": site.get("version") or 0,
            "live": {v["key"]: {"type": v["type"], **v["value"]} for v in site.get("live") or []},
            "drafts": {d["key"]: ({"type": d["type"], **d["draft"]} if d["draft"] is not None else None) for d in await webview.drafts(site["id"])}}


async def _edit(action: str, body: dict, origin: str) -> dict:
    token = body.get("token")
    fresh = {}
    if action == "open" and body.get("code"):
        token = fresh["token"] = await webview.trade_code(body["code"])
    site, user = await webview.editor(token, origin)
    if action == "open":
        return {**fresh, **await _state(site, user)}
    if action == "fields":
        await webview.remember_fields(site["id"], body.get("fields"))
        return {"ok": True}
    if action == "save":
        value = await webview.save_draft(site, user, body.get("key"), body.get("type"), body.get("value"))
        return {"value": value, "drafts": await db.webview_fields.count_documents({"site_id": site["id"], "draft": {"$exists": True}})}
    if action == "publish":
        version = await webview.publish(site, user)
        await _log(f"Published website: {site['name']}", site, user, {"changed": version["changed"]})
        return await _state({**site, **(await db.webview_sites.find_one({"id": site["id"]}, {"_id": 0}))}, user)
    raise HTTPException(status_code=404, detail="Not found")


@public_webview_router.post("/edit/picture")
async def edit_picture(request: Request, token: str = Form(""), file: UploadFile = File(...)):
    origin = request.headers.get("origin", "")
    try:
        site, user = await webview.editor(token, origin)
        if not is_s3_configured():
            raise HTTPException(status_code=503, detail="Clara can't store pictures at the moment")
        body = await file.read(MAX_PICTURE + 1)
        if len(body) > MAX_PICTURE:
            raise HTTPException(status_code=413, detail="This picture is too large (at most 20 MB)")
        from starlette.concurrency import run_in_threadpool
        body, kind, ext = await run_in_threadpool(webview.prepare_picture, body)
        stored = await upload_file_to_s3(body, f"media/webview/{site['id']}/{uuid4().hex}.{ext}", kind, main_site_id=site["main_site_id"],
                                         user_id=user["id"], user_name=user.get("name"))
        at = webview.now()
        title = (file.filename or "Picture")[:200]
        # Also in the Media Library, so the customer finds it back there
        await db.media_assets.insert_one({
            "id": str(uuid4()), "team_id": user.get("team_id"), "main_site_id": site["main_site_id"], "uploaded_by": user["id"],
            "kind": "image", "title": title, "file_storage_key": stored["key"], "s3_url": stored["url"], "original_filename": title,
            "mime_type": kind, "size": len(body), "duration_seconds": None, "folder_id": None, "created_at": at, "updated_at": at})
        return _answer({"url": stored["url"]}, origin)
    except HTTPException as e:
        return _answer({"detail": e.detail}, origin, e.status_code)


@public_webview_router.post("/edit/{action}")
async def edit(action: str, request: Request):
    origin = request.headers.get("origin", "")
    try:
        raw = await request.body()
        if len(raw) > MAX_BODY:
            raise HTTPException(status_code=413, detail="Too much at once")
        try:
            body = json.loads(raw)
        except ValueError:
            body = None
        if not isinstance(body, dict):
            raise HTTPException(status_code=400, detail="Invalid request")
        return _answer(await _edit(action, body, origin), origin)
    except HTTPException as e:  # answered here, so that the website may read why
        return _answer({"detail": e.detail}, origin, e.status_code)
