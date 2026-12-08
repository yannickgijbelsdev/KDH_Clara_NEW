"""Trackable QR codes.

Editors create a QR record whose short link (/api/q/{code}) is encoded in the QR image.
Each scan is logged (time, device, OS, browser, country, city; no IP stored) and the
visitor is redirected to the target. Clara Campaigns reads the data per QR code via
/api/public/qr/{code}/stats|scans?token=... (token-protected, read-only).
"""
import hashlib
import hmac
import ipaddress
import logging
import os
import re
import secrets
from datetime import datetime, timezone, timedelta
from typing import Literal, Optional
from urllib.parse import unquote

import httpx
from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Request
from fastapi.responses import JSONResponse, RedirectResponse
from pydantic import BaseModel

from database import db
from services.auth import require_editor_or_admin
from services.main_site_context import get_main_site_id_from_header
from routers.public_schedule import _public_base_url

logger = logging.getLogger(__name__)

qr_router = APIRouter(tags=["QR Codes"])

CODE_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789"
URL_RE = re.compile(r"^https?://[^\s]+$", re.IGNORECASE)
BOT_RE = re.compile(r"bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|curl|wget|python-requests|headless", re.I)
PUBLIC_HEADERS = {"Access-Control-Allow-Origin": "*", "Cache-Control": "no-store"}
SCAN_FIELDS = {"_id": 0, "id": 1, "scanned_at": 1, "device_type": 1, "os": 1, "browser": 1,
               "country": 1, "city": 1, "unique": 1}


class QrCreate(BaseModel):
    target_url: Optional[str] = None
    label: Optional[str] = None
    content_id: Optional[str] = None
    tracking_enabled: bool = True
    destination_type: Literal["url", "article"] = "url"
    target_content_id: Optional[str] = None
    target_wp_site_id: Optional[str] = None
    fallback_url: Optional[str] = None


class QrUpdate(BaseModel):
    target_url: Optional[str] = None
    label: Optional[str] = None
    tracking_enabled: Optional[bool] = None
    destination_type: Optional[Literal["url", "article"]] = None
    target_content_id: Optional[str] = None
    target_wp_site_id: Optional[str] = None
    fallback_url: Optional[str] = None


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _validate_url(url: str) -> str:
    url = (url or "").strip()
    if not URL_RE.match(url):
        raise HTTPException(status_code=400, detail="Tracking only works for links starting with http:// or https://")
    return url


LIVE_PUBLISH = {"wp_status": "publish", "wp_permalink": {"$nin": [None, ""]}}


async def resolve_article_url(content_id: str, wp_site_id: Optional[str] = None) -> Optional[str]:
    """Live public URL of a Clara article (preferring the chosen station), or None when deleted / offline."""
    item = await db.content_items.find_one({"id": content_id}, {"_id": 0, "id": 1, "deleted_at": 1, "slug": 1, "status": 1,
                                                               "approval_status": 1, "main_site_id": 1})
    if item is None or item.get("deleted_at"):
        return None
    query = {"content_item_id": content_id, **LIVE_PUBLISH}
    pub = None
    if wp_site_id:
        pub = await db.content_item_publishes.find_one({**query, "wordpress_site_id": wp_site_id}, {"_id": 0, "wp_permalink": 1})
    if not pub:
        pub = await db.content_item_publishes.find_one(query, {"_id": 0, "wp_permalink": 1}, sort=[("updated_at", -1)])
    return pub["wp_permalink"] if pub else await _site_article_url(item)


async def _site_article_url(item: dict, templates: Optional[dict] = None) -> Optional[str]:
    """Address of a published article on its own (non-WordPress) website, from the site's article URL template."""
    if item.get("deleted_at") or item.get("status") != "published" or item.get("approval_status") != "approved":
        return None
    if templates is None:
        site = await db.main_sites.find_one({"id": item.get("main_site_id")}, {"_id": 0, "article_url_template": 1})
        tpl = (site or {}).get("article_url_template")
    else:
        tpl = templates.get(item.get("main_site_id"))
    return tpl.replace("{slug}", item.get("slug") or item["id"]) if tpl else None


async def _redirect_target(qr: dict) -> Optional[str]:
    if qr.get("destination_type") == "article" and qr.get("target_content_id"):
        return await resolve_article_url(qr["target_content_id"], qr.get("target_wp_site_id")) or qr.get("fallback_url")
    return qr.get("target_url")


async def _destination_fields(body, current: dict) -> dict:
    """Validate destination settings; the QR image (short link) never changes."""
    dest = body.destination_type or current.get("destination_type") or "url"
    out = {"destination_type": dest}
    if body.fallback_url is not None:
        out["fallback_url"] = _validate_url(body.fallback_url) if body.fallback_url.strip() else None
    if dest == "article":
        cid = body.target_content_id or current.get("target_content_id")
        item = await db.content_items.find_one({"id": cid}, {"_id": 0, "title": 1}) if cid else None
        if not item:
            raise HTTPException(status_code=400, detail="Choose an article to link the QR code to")
        fallback = out.get("fallback_url", current.get("fallback_url"))
        if not fallback:
            raise HTTPException(status_code=400, detail="A fallback URL is required for article destinations")
        site = body.target_wp_site_id if body.target_wp_site_id is not None else (
            current.get("target_wp_site_id") if cid == current.get("target_content_id") else None)
        out.update(target_content_id=cid, target_content_title=item.get("title"), target_wp_site_id=site or None)
        out["target_url"] = await resolve_article_url(cid, site) or fallback
    else:
        if body.target_url is not None:
            out["target_url"] = _validate_url(body.target_url)
        elif current.get("destination_type") == "article" and current.get("fallback_url"):
            out["target_url"] = current["fallback_url"]
        elif not current.get("target_url"):
            raise HTTPException(status_code=400, detail="Enter a destination URL")
        out.update(target_content_id=None, target_content_title=None, target_wp_site_id=None)
    return out


def _links(base: str, qr: dict) -> dict:
    return {
        "tracking_url": f"{base}/api/q/{qr['code']}",
        "api_url": f"{base}/api/public/qr/{qr['code']}/stats?token={qr['api_token']}",
        "scans_api_url": f"{base}/api/public/qr/{qr['code']}/scans?token={qr['api_token']}",
    }


def _public_qr(base: str, qr: dict) -> dict:
    keys = ("id", "code", "label", "target_url", "content_id", "tracking_enabled",
            "scan_count", "unique_scan_count", "last_scan_at", "created_at", "updated_at",
            "destination_type", "target_content_id", "target_content_title", "target_wp_site_id", "fallback_url")
    return {**{k: qr.get(k) for k in keys}, **_links(base, qr)}


async def _new_code() -> str:
    for _ in range(10):
        code = "".join(secrets.choice(CODE_ALPHABET) for _ in range(8))
        if not await db.qr_codes.find_one({"code": code}, {"_id": 1}):
            return code
    raise HTTPException(status_code=500, detail="Could not allocate a QR code")


_backfilled = False


async def _backfill_main_site_ids():
    """Older QR codes have no main_site_id: take it from their article, once."""
    global _backfilled
    if _backfilled:
        return
    _backfilled = True
    async for qr in db.qr_codes.find({"main_site_id": {"$in": [None, ""]}, "content_id": {"$nin": [None, ""]}},
                                     {"_id": 0, "id": 1, "content_id": 1}):
        item = await db.content_items.find_one({"id": qr["content_id"]}, {"_id": 0, "main_site_id": 1})
        if item and item.get("main_site_id"):
            await db.qr_codes.update_one({"id": qr["id"]}, {"$set": {"main_site_id": item["main_site_id"]}})


async def _scope(request: Request, current_user: dict) -> dict:
    """QR codes and their scans belong to one site. Inside a site (X-Main-Site-ID,
    which the site-access middleware has checked) only that site's codes are
    visible, so one customer never sees another's tracking links.
    Outside a site: the team's codes, or your own when you have no team."""
    await _backfill_main_site_ids()
    main_site_id = await get_main_site_id_from_header(request)
    if main_site_id:
        return {"main_site_id": main_site_id}
    team_id = current_user.get("team_id")
    return {"team_id": team_id} if team_id else {"team_id": None, "created_by": current_user.get("id")}


async def _owned_qr(qr_id: str, request: Request, current_user: dict) -> dict:
    qr = await db.qr_codes.find_one({"id": qr_id, **await _scope(request, current_user)}, {"_id": 0})
    if not qr:
        raise HTTPException(status_code=404, detail="QR code not found")
    return qr


@qr_router.post("/qr-codes")
async def create_qr_code(body: QrCreate, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    now = _now().isoformat()
    qr = {
        "id": secrets.token_hex(12), "code": await _new_code(), "api_token": secrets.token_urlsafe(24),
        **await _destination_fields(body, {}), "label": (body.label or "").strip()[:120] or None,
        "content_id": body.content_id, "tracking_enabled": body.tracking_enabled,
        "team_id": current_user.get("team_id"), "main_site_id": await get_main_site_id_from_header(request),
        "created_by": current_user.get("id"), "scan_count": 0, "unique_scan_count": 0,
        "last_scan_at": None, "created_at": now, "updated_at": now,
    }
    await db.qr_codes.insert_one({**qr})
    return _public_qr(_public_base_url(request), qr)


@qr_router.get("/qr-codes")
async def list_qr_codes(request: Request, content_id: Optional[str] = None,
                        current_user: dict = Depends(require_editor_or_admin)):
    query = await _scope(request, current_user)
    if content_id:
        query["content_id"] = content_id
    items = await db.qr_codes.find(query, {"_id": 0}).sort("created_at", -1).to_list(500)
    base = _public_base_url(request)
    return [_public_qr(base, q) for q in items]


@qr_router.get("/qr-codes/by-code/{code:path}")
async def get_qr_by_code(code: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    """Look up an existing (e.g. already printed) tracking link by its code or full /api/q/ URL."""
    code = unquote(code).strip().rstrip("/").split("/")[-1].split("?")[0]
    qr = await db.qr_codes.find_one({"code": code, **await _scope(request, current_user)}, {"_id": 0, "id": 1})
    if not qr:
        raise HTTPException(status_code=404, detail="No tracking link found with that code")
    return await get_qr_code(qr["id"], request, current_user)


@qr_router.get("/qr-codes/{qr_id}")
async def get_qr_code(qr_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    qr = await _owned_qr(qr_id, request, current_user)
    is_article = qr.get("destination_type") == "article"
    article_url = await resolve_article_url(qr.get("target_content_id") or "", qr.get("target_wp_site_id")) if is_article else None
    live = (article_url or qr.get("fallback_url")) if is_article else qr.get("target_url")
    return {**_public_qr(_public_base_url(request), {**qr, "target_url": live or qr.get("target_url")}),
            "article_available": bool(not is_article or article_url)}


@qr_router.get("/qr-article-options")
async def qr_article_options(request: Request, search: str = Query("", max_length=500), id: str = Query("", max_length=100),
                             current_user: dict = Depends(require_editor_or_admin)):
    """Light article picker: title search, or paste an article URL to find it."""
    main_site_id = await get_main_site_id_from_header(request)
    scope = {"deleted_at": None, **({"main_site_id": main_site_id} if main_site_id else {"team_id": current_user.get("team_id")})}
    term = search.strip()
    matched_site = None
    if id:
        query = {**scope, "id": id}
    elif URL_RE.match(term):
        url = term.split("#")[0].split("?")[0].rstrip("/")
        pub = await db.content_item_publishes.find_one(
            {"wp_status": "publish", "wp_permalink": {"$regex": f"^{re.escape(url)}/?$", "$options": "i"}},
            {"_id": 0, "content_item_id": 1, "wordpress_site_id": 1})
        ids = [pub["content_item_id"]] if pub else []
        matched_site = pub.get("wordpress_site_id") if pub else None
        query = {**scope, "id": {"$in": ids}}
    elif term:
        query = {**scope, "title": {"$regex": re.escape(term), "$options": "i"}}
    else:
        query = scope
    items = await db.content_items.find(query, {"_id": 0, "id": 1, "title": 1, "status": 1, "slug": 1, "approval_status": 1,
                                                "main_site_id": 1}).sort("updated_at", -1).to_list(30)
    msids = list({i.get("main_site_id") for i in items if i.get("main_site_id")} | ({main_site_id} if main_site_id else set()))
    templates = {m["id"]: m.get("article_url_template") for m in await db.main_sites.find(
        {"id": {"$in": msids}}, {"_id": 0, "id": 1, "article_url_template": 1}).to_list(100)}
    pubs = await db.content_item_publishes.find(
        {"content_item_id": {"$in": [i["id"] for i in items]}, **LIVE_PUBLISH},
        {"_id": 0, "content_item_id": 1, "wordpress_site_id": 1, "wp_permalink": 1}).to_list(300)
    site_ids = list({p.get("wordpress_site_id") for p in pubs if p.get("wordpress_site_id")})
    names = {w["id"]: w.get("name") for w in await db.wordpress_sites.find({"id": {"$in": site_ids}}, {"_id": 0, "id": 1, "name": 1}).to_list(100)}
    for i in items:
        i["published"] = [{"wp_site_id": p.get("wordpress_site_id"), "site_name": names.get(p.get("wordpress_site_id"), ""),
                           "url": p["wp_permalink"]} for p in pubs if p["content_item_id"] == i["id"]]
        i["site_url"] = await _site_article_url(i, templates)
        i["url_template"] = templates.get(i.get("main_site_id"))
        i["is_public"] = i.get("status") == "published" and i.get("approval_status") == "approved"
    return {"items": items, "matched_wp_site_id": matched_site,
            "article_url_template": templates.get(main_site_id) if main_site_id else None}


class ArticleUrlTemplate(BaseModel):
    content_id: str
    template: str


@qr_router.put("/qr-article-url-template")
async def set_article_url_template(body: ArticleUrlTemplate, current_user: dict = Depends(require_editor_or_admin)):
    """Set how a site's own website builds article addresses, e.g. https://example.be/nieuws/{slug}."""
    tpl = body.template.strip()
    if "{slug}" not in tpl or not URL_RE.match(tpl.replace("{slug}", "x")):
        raise HTTPException(status_code=400, detail="Enter a web address that contains {slug}, e.g. https://example.be/nieuws/{slug}")
    item = await db.content_items.find_one({"id": body.content_id, "deleted_at": None,
                                            **({"team_id": current_user["team_id"]} if current_user.get("team_id") else {})},
                                           {"_id": 0, "main_site_id": 1})
    if not item or not item.get("main_site_id"):
        raise HTTPException(status_code=404, detail="Article not found")
    await db.main_sites.update_one({"id": item["main_site_id"]}, {"$set": {"article_url_template": tpl}})
    return {"main_site_id": item["main_site_id"], "article_url_template": tpl}


@qr_router.patch("/qr-codes/{qr_id}")
async def update_qr_code(qr_id: str, body: QrUpdate, request: Request,
                         current_user: dict = Depends(require_editor_or_admin)):
    qr = await _owned_qr(qr_id, request, current_user)
    patch = {"updated_at": _now().isoformat()}
    if any(v is not None for v in (body.target_url, body.destination_type, body.target_content_id,
                                   body.target_wp_site_id, body.fallback_url)):
        patch.update(await _destination_fields(body, qr))
    if body.label is not None:
        patch["label"] = body.label.strip()[:120] or None
    if body.tracking_enabled is not None:
        patch["tracking_enabled"] = body.tracking_enabled
    await db.qr_codes.update_one({"id": qr_id}, {"$set": patch})
    return _public_qr(_public_base_url(request), {**qr, **patch})


@qr_router.post("/qr-codes/{qr_id}/rotate-token")
async def rotate_qr_token(qr_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    qr = await _owned_qr(qr_id, request, current_user)
    token = secrets.token_urlsafe(24)
    await db.qr_codes.update_one({"id": qr_id}, {"$set": {"api_token": token, "updated_at": _now().isoformat()}})
    return _public_qr(_public_base_url(request), {**qr, "api_token": token})


# ── Scan tracking ──

def _parse_ua(ua: str) -> dict:
    u = ua.lower()
    if "ipad" in u or "tablet" in u or ("android" in u and "mobile" not in u):
        device = "tablet"
    elif "mobi" in u or "iphone" in u or "android" in u:
        device = "mobile"
    else:
        device = "desktop"
    if "iphone" in u or "ipad" in u or "ios" in u:
        os_name = "iOS"
    elif "android" in u:
        os_name = "Android"
    elif "windows" in u:
        os_name = "Windows"
    elif "mac os" in u or "macintosh" in u:
        os_name = "macOS"
    elif "linux" in u:
        os_name = "Linux"
    else:
        os_name = "Other"
    for name, marker in (("Edge", "edg/"), ("Samsung Internet", "samsungbrowser"), ("Opera", "opr/"),
                         ("Firefox", "firefox"), ("Chrome", "chrome"), ("Chrome", "crios"), ("Safari", "safari")):
        if marker in u:
            return {"device_type": device, "os": os_name, "browser": name}
    return {"device_type": device, "os": os_name, "browser": "Other"}


def _client_ip(request: Request) -> str:
    h = request.headers
    return (h.get("cf-connecting-ip") or (h.get("x-forwarded-for") or "").split(",")[0].strip()
            or (request.client.host if request.client else ""))


def _header_geo(request: Request) -> dict:
    h = request.headers
    country = (h.get("cf-ipcountry") or "").upper()
    city = unquote(h.get("cf-ipcity") or "")
    return {"country": country if country and country not in ("XX", "T1") else None, "city": city or None}


_geo_cache: dict = {}


async def _lookup_geo(ip: str) -> dict:
    try:
        if not ipaddress.ip_address(ip).is_global:
            return {}
    except ValueError:
        return {}
    if ip in _geo_cache:
        return _geo_cache[ip]
    geo = {}
    try:
        async with httpx.AsyncClient(timeout=4) as client:
            r = await client.get(f"https://ipwho.is/{ip}", params={"fields": "success,country_code,city"})
            data = r.json() if r.status_code == 200 else {}
            if data.get("success"):
                geo = {"country": data.get("country_code"), "city": data.get("city")}
            else:
                r = await client.get(f"https://ipapi.co/{ip}/json/")
                data = r.json() if r.status_code == 200 else {}
                if not data.get("error"):
                    geo = {"country": data.get("country_code"), "city": data.get("city")}
    except Exception as e:
        logger.debug("Geo lookup failed: %s", e)
    if geo:
        if len(_geo_cache) > 5000:
            _geo_cache.clear()
        _geo_cache[ip] = geo
    return geo


async def _record_scan(qr_id: str, ua: str, ip: str, geo: dict):
    now = _now()
    # Keyed, daily-rotating hash: counts unique visitors without storing (or exposing) the IP.
    visitor = hmac.new(os.environ["JWT_SECRET"].encode(), f"{qr_id}|{ip}|{ua}|{now.date().isoformat()}".encode(),
                       hashlib.sha256).hexdigest()
    burst = await db.qr_scans.count_documents(
        {"qr_id": qr_id, "visitor": visitor, "scanned_at": {"$gte": (now - timedelta(minutes=1)).isoformat()}})
    if burst >= 5:
        return
    if not geo.get("country"):
        geo = {**geo, **{k: v for k, v in (await _lookup_geo(ip)).items() if v}}
    unique = not await db.qr_scans.find_one({"qr_id": qr_id, "visitor": visitor}, {"_id": 1})
    scan = {"id": secrets.token_hex(12), "qr_id": qr_id, "scanned_at": now.isoformat(), "visitor": visitor,
            "unique": unique, "country": geo.get("country"), "city": geo.get("city"), **_parse_ua(ua)}
    await db.qr_scans.insert_one({**scan})
    await db.qr_codes.update_one({"id": qr_id}, {
        "$inc": {"scan_count": 1, "unique_scan_count": 1 if unique else 0},
        "$set": {"last_scan_at": scan["scanned_at"]},
    })


@qr_router.api_route("/q/{code}", methods=["GET", "HEAD"])
async def qr_redirect(code: str, request: Request, background: BackgroundTasks):
    qr = await db.qr_codes.find_one({"code": code}, {"_id": 0, "id": 1, "target_url": 1, "tracking_enabled": 1,
                                                    "destination_type": 1, "target_content_id": 1, "target_wp_site_id": 1,
                                                    "fallback_url": 1})
    if not qr:
        raise HTTPException(status_code=404, detail="QR code not found")
    target = await _redirect_target(qr)
    if not target:
        raise HTTPException(status_code=404, detail="QR destination not available")
    ua = request.headers.get("user-agent") or ""
    if qr.get("tracking_enabled") and request.method == "GET" and not BOT_RE.search(ua):
        background.add_task(_record_scan, qr["id"], ua, _client_ip(request), _header_geo(request))
    return RedirectResponse(target, status_code=302, headers={"Cache-Control": "no-store"})


# ── Public read API for Clara Campaigns ──

async def _qr_for_token(code: str, request: Request, token: Optional[str]) -> dict:
    token = token or request.headers.get("x-api-key")
    qr = await db.qr_codes.find_one({"code": code}, {"_id": 0})
    if not qr or not token or not secrets.compare_digest(token, qr["api_token"]):
        raise HTTPException(status_code=401, detail="Invalid QR code or token")
    return qr


async def _group(qr_id: str, field: str, since: Optional[str]) -> list:
    match = {"qr_id": qr_id, **({"scanned_at": {"$gte": since}} if since else {})}
    rows = await db.qr_scans.aggregate([
        {"$match": match},
        {"$group": {"_id": f"${field}", "scans": {"$sum": 1}, "unique": {"$sum": {"$cond": ["$unique", 1, 0]}}}},
        {"$sort": {"scans": -1}},
    ]).to_list(500)
    return [{"value": r["_id"] or "Unknown", "scans": r["scans"], "unique": r["unique"]} for r in rows]


@qr_router.get("/public/qr/{code}/stats")
async def public_qr_stats(code: str, request: Request, token: Optional[str] = None,
                          days: int = Query(90, ge=1, le=3650)):
    qr = await _qr_for_token(code, request, token)
    since = (_now() - timedelta(days=days)).isoformat()
    by_day_raw = await db.qr_scans.aggregate([
        {"$match": {"qr_id": qr["id"], "scanned_at": {"$gte": since}}},
        {"$group": {"_id": {"$dateToString": {"format": "%Y-%m-%d", "timezone": "Europe/Brussels",
                                              "date": {"$dateFromString": {"dateString": "$scanned_at"}}}},
                    "scans": {"$sum": 1},
                    "unique": {"$sum": {"$cond": ["$unique", 1, 0]}}}},
        {"$sort": {"_id": 1}},
    ]).to_list(4000)
    first = await db.qr_scans.find_one({"qr_id": qr["id"]}, {"_id": 0, "scanned_at": 1}, sort=[("scanned_at", 1)])
    content = await db.content_items.find_one({"id": qr.get("content_id")}, {"_id": 0, "title": 1}) if qr.get("content_id") else None
    recent = await db.qr_scans.find({"qr_id": qr["id"]}, SCAN_FIELDS).sort("scanned_at", -1).to_list(50)
    payload = {
        "qr": {**{k: qr.get(k) for k in ("code", "label", "target_url", "tracking_enabled", "content_id", "created_at")},
               "content_title": (content or {}).get("title"),
               "tracking_url": f"{_public_base_url(request)}/api/q/{qr['code']}"},
        "period_days": days,
        "timezone": "Europe/Brussels",
        "_notes": "totals are all-time; by_* breakdowns cover the last period_days; by_day uses Europe/Brussels dates.",
        "totals": {"scans": qr.get("scan_count", 0), "unique_scans": qr.get("unique_scan_count", 0),
                   "first_scan_at": (first or {}).get("scanned_at"), "last_scan_at": qr.get("last_scan_at")},
        "by_day": [{"date": r["_id"], "scans": r["scans"], "unique": r["unique"]} for r in by_day_raw],
        "by_device": await _group(qr["id"], "device_type", since),
        "by_os": await _group(qr["id"], "os", since),
        "by_browser": await _group(qr["id"], "browser", since),
        "by_country": await _group(qr["id"], "country", since),
        "by_city": await _group(qr["id"], "city", since),
        "recent_scans": recent,
        "generated_at": _now().isoformat(),
    }
    return JSONResponse(payload, headers=PUBLIC_HEADERS)


@qr_router.get("/public/qr/{code}/scans")
async def public_qr_scans(code: str, request: Request, token: Optional[str] = None,
                          since: Optional[str] = None, limit: int = Query(500, ge=1, le=5000)):
    """Raw scans in chronological order. Pass the last `next_since` to fetch only new scans."""
    qr = await _qr_for_token(code, request, token)
    query = {"qr_id": qr["id"], **({"scanned_at": {"$gt": since}} if since else {})}
    scans = await db.qr_scans.find(query, SCAN_FIELDS).sort("scanned_at", 1).to_list(limit)
    return JSONResponse({
        "code": qr["code"], "count": len(scans), "scans": scans,
        "next_since": scans[-1]["scanned_at"] if scans else since, "has_more": len(scans) == limit,
    }, headers=PUBLIC_HEADERS)
