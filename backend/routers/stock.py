"""Royalty-free stock photos for articles (Unsplash, Pexels, Pixabay, Openverse, Wikimedia Commons)."""
import uuid
from datetime import datetime, timezone
from typing import Dict, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel

from database import db
from services.article_media import schedule_article_media_sync
from services.auth import get_current_user, require_editor_or_admin
from services.main_site_context import get_main_site_id_from_header
from services.s3_storage import delete_file_from_s3, is_s3_configured, upload_file_to_s3
from services.security.encryption import decrypt, encrypt, mask
from services import stock_photos as stock

stock_router = APIRouter(prefix="/stock", tags=["Stock photos"])

EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp"}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _keys(main_site_id: Optional[str]) -> Dict[str, str]:
    """API key per provider: the site's own key first, then the server's."""
    doc = await db.stock_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) if main_site_id else None
    saved = (doc or {}).get("keys") or {}
    out = {}
    for pid, meta in stock.PROVIDERS.items():
        if not meta["needs_key"]:
            out[pid] = ""
            continue
        key = ""
        if saved.get(pid):
            try:
                key = decrypt(saved[pid])
            except Exception:
                key = ""
        out[pid] = key or stock.provider_key_from_env(pid)
    return out


def _disabled(doc) -> set:
    return set((doc or {}).get("disabled") or [])


async def _ready(main_site_id) -> Dict[str, str]:
    keys = await _keys(main_site_id)
    doc = await db.stock_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) if main_site_id else None
    off = _disabled(doc)
    return {p: k for p, k in keys.items()
            if p not in off and (k or not stock.PROVIDERS[p]["needs_key"])}


async def _is_site_admin(current_user: dict, main_site_id: Optional[str]) -> bool:
    if current_user.get("is_network_admin") or current_user.get("is_system_admin") or current_user.get("role") == "admin":
        return True
    if not main_site_id:
        return False
    access = await db.main_site_users.find_one(
        {"user_id": current_user["id"], "main_site_id": main_site_id}, {"_id": 0, "role": 1})
    return (access or {}).get("role") == "admin"


@stock_router.get("/providers")
async def list_providers(request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await get_main_site_id_from_header(request)
    doc = await db.stock_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) if main_site_id else None
    saved = (doc or {}).get("keys") or {}
    keys = await _keys(main_site_id)
    off = _disabled(doc)
    out = []
    for pid, meta in stock.PROVIDERS.items():
        has_key = bool(keys.get(pid))
        source = "site" if saved.get(pid) else ("server" if has_key else None)
        out.append({
            "id": pid, "name": meta["name"], "site": meta["site"], "license": meta["license"],
            "license_url": meta["license_url"], "needs_key": meta["needs_key"], "key_url": meta.get("key_url"),
            "enabled": pid not in off,
            "ready": pid not in off and (has_key or not meta["needs_key"]),
            "key_source": source,
            "key_hint": mask(decrypt(saved[pid])) if source == "site" else None,
        })
    return {"providers": out, "can_manage": await _is_site_admin(current_user, main_site_id)}


class StockSettingsUpdate(BaseModel):
    keys: Optional[Dict[str, Optional[str]]] = None  # empty string removes the site's key
    disabled: Optional[list] = None


@stock_router.put("/settings")
async def update_settings(data: StockSettingsUpdate, request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id:
        raise HTTPException(status_code=400, detail="X-Main-Site-ID header is required")
    if not await _is_site_admin(current_user, main_site_id):
        raise HTTPException(status_code=403, detail="Only site admins can change stock photo sources.")
    doc = await db.stock_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) or {}
    keys = dict(doc.get("keys") or {})
    for pid, value in (data.keys or {}).items():
        if pid not in stock.PROVIDERS or not stock.PROVIDERS[pid]["needs_key"] or value is None:
            continue
        value = value.strip()
        if value:
            try:
                await stock.search(pid, value, "nature", per_page=3)
            except stock.StockError as e:
                raise HTTPException(status_code=400, detail=str(e))
            keys[pid] = encrypt(value)
        else:
            keys.pop(pid, None)
    update = {"main_site_id": main_site_id, "keys": keys, "updated_at": _now(), "updated_by": current_user["id"]}
    if data.disabled is not None:
        update["disabled"] = [p for p in data.disabled if p in stock.PROVIDERS]
    await db.stock_settings.update_one({"main_site_id": main_site_id}, {"$set": update}, upsert=True)
    return await list_providers(request, current_user)


@stock_router.get("/suggestions")
async def suggestions(title: str = Query("", max_length=500), excerpt: str = Query("", max_length=2000),
                      current_user: dict = Depends(get_current_user)):
    return {"suggestions": stock.suggest(title, excerpt), "lang": stock.guess_lang(f"{title} {excerpt}")}


@stock_router.get("/search")
async def search_photos(
    request: Request,
    q: str = Query(..., min_length=1, max_length=120),
    provider: str = "all",
    page: int = Query(1, ge=1, le=50),
    per_page: int = Query(24, ge=3, le=60),
    orientation: Optional[str] = Query(None, pattern="^(landscape|portrait|square)$"),
    lang: Optional[str] = Query(None, pattern="^(nl|en|fr|de)$"),
    current_user: dict = Depends(get_current_user),
):
    main_site_id = await get_main_site_id_from_header(request)
    ready = await _ready(main_site_id)
    lang = lang or stock.guess_lang(q)
    if provider == "all":
        if not ready:
            raise HTTPException(status_code=400, detail="No stock sources are switched on")
        items, total, errors = await stock.search_many(ready, q.strip(), page, per_page, lang, orientation)
        if not items and errors and len(errors) == len(ready):
            raise HTTPException(status_code=502, detail=next(iter(errors.values())))
        return {"results": items, "total": total, "page": page, "errors": errors}
    if provider not in stock.PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown source")
    if provider not in ready:
        raise HTTPException(status_code=400, detail=f"{stock.PROVIDERS[provider]['name']} is not set up yet")
    try:
        items, total = await stock.search(provider, ready[provider], q.strip(), page, per_page, lang, orientation)
    except stock.StockError as e:
        raise HTTPException(status_code=502, detail=str(e))
    return {"results": items, "total": total, "page": page, "errors": {}}


class UseStockPhoto(BaseModel):
    provider: str
    photo_id: str
    content_id: Optional[str] = None
    target: str = "featured"  # featured | inline


async def _find_content(content_id: str, main_site_id: Optional[str], current_user: dict) -> dict:
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        query["team_id"] = current_user.get("team_id")
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    return content


def _attribution(item: dict) -> dict:
    return {
        "credit": item["provider_name"],
        "photographer": item["author"],
        "license": item["license"],
        "source_url": item["page_url"],
    }


@stock_router.post("/use")
async def use_photo(data: UseStockPhoto, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    """Copy a stock photo into Clara's storage and attach it to an article with its credits."""
    if data.target not in ("featured", "inline"):
        raise HTTPException(status_code=400, detail="Unknown target")
    if data.target == "featured" and not data.content_id:
        raise HTTPException(status_code=400, detail="content_id is required for a featured image")
    main_site_id = await get_main_site_id_from_header(request)
    content = await _find_content(data.content_id, main_site_id, current_user) if data.content_id else None

    ready = await _ready(main_site_id)
    if data.provider not in ready:
        raise HTTPException(status_code=400, detail="This source is not set up")
    if not is_s3_configured():
        raise HTTPException(status_code=503, detail="Object storage is not configured")

    try:
        item, blob, mime = await stock.fetch(data.provider, ready[data.provider], data.photo_id)
    except stock.StockError as e:
        raise HTTPException(status_code=502, detail=str(e))

    scope = main_site_id or (content or {}).get("main_site_id") or current_user.get("team_id") or "shared"
    ext = EXT.get(mime, ".jpg")
    if data.target == "featured":
        key = f"content/{scope}/{data.content_id}_{uuid.uuid4().hex[:8]}{ext}"
    else:
        key = f"editor/{uuid.uuid4()}{ext}"
    file_name = f"{item['provider']}-{item['id']}{ext}"
    result = await upload_file_to_s3(blob, key, mime, main_site_id=main_site_id,
                                     user_id=current_user.get("id"), user_name=current_user.get("name"))
    attr = _attribution(item)
    now = _now()

    if data.target == "featured":
        old = (content or {}).get("featured_image") or {}
        old_key = old.get("file_storage_key") or ""
        if old_key.startswith("content/"):
            try:
                await delete_file_from_s3(old_key)
            except Exception:
                pass
        image = {
            "file_storage_key": result["key"], "s3_url": result["url"], "file_name": file_name,
            "mime_type": mime, "size": len(blob),
            "photo_credit": attr["credit"], "photo_photographer": attr["photographer"],
            "photo_copyright": attr["photographer"], "photo_license": attr["license"],
            "photo_source_url": attr["source_url"],
            "stock": {"provider": item["provider"], "id": item["id"]},
        }
        await db.content_items.update_one({"id": data.content_id},
                                          {"$set": {"featured_image": image, "updated_at": now}})
        schedule_article_media_sync(data.content_id)
        return {"success": True, "featured_image": image, "photo": item}

    await db.editor_uploads.insert_one({
        "file_storage_key": result["key"], "filename": file_name, "mime_type": mime, "size": len(blob),
        "user_id": current_user.get("id"), "created_at": now, "stock": {"provider": item["provider"], "id": item["id"]},
    })
    if content:
        attrs = content.get("image_attributions") if isinstance(content.get("image_attributions"), dict) else {}
        await db.content_items.update_one(
            {"id": data.content_id},
            {"$set": {"image_attributions": {**attrs, result["url"]: attr}, "updated_at": now}})
    return {"success": True, "url": result["url"], "alt": item["title"], "attribution": attr, "photo": item}
