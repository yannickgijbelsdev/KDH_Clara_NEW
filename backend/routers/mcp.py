"""MCP server for Clara.

Each user creates a personal connector token in their profile. AI clients
connect to `/api/mcp` with `Authorization: Bearer <token>` and act with that
user's own rights. Apps that can only take a URL (Claude.ai, ChatGPT) use
`/api/mcp/c/<token>`; the token is masked in the access log. Tokens expire
after 30, 90 or 365 days.

Transport: MCP Streamable HTTP, JSON responses only (no server-initiated stream).
"""
import hashlib
import json
import logging
import os
import re
import secrets
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Any, Optional
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel

from database import db
from services.auth import get_current_user

log = logging.getLogger(__name__)

mcp_router = APIRouter(prefix="/mcp", tags=["MCP"])

SERVER_INFO = {"name": "clara", "title": "Clara", "version": "1.3.0"}  # bump when tools change, so apps fetch the list again
PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
LOCAL_TZ = ZoneInfo("Europe/Brussels")
EDIT_ROLES = {"admin", "news_admin", "editor"}
MAX_TOKENS_PER_USER = 10

INSTRUCTIONS = (
    "Clara manages radio stations and their websites: shows and schedules, "
    "articles in the content library, and the sites a user has access to. "
    "Call list_sites first; other tools take a site slug from that list. "
    "For a show's rundown: get_schedule gives each show's id, get_rundown reads it, "
    "add_rundown_items / update_rundown_item / move_rundown_item / delete_rundown_item change it. "
    "Article text may use Markdown (**bold**, *italic*, <u>underline</u>, headings, lists, links) or HTML; "
    "format_article_text formats words in an existing article, like the editor toolbar. "
    "create_draft saves a new article as a draft. publish_article puts an article "
    "live on the site; only site admins and news admins may do that, and the "
    "article needs a featured image with a photo credit (give image_url and "
    "image_credit to create_draft). Only publish when the user asks for it."
)


# ── Tokens ───────────────────────────────────────────────────────────

def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _public_base(request: Request) -> str:
    from services.public_url import public_base
    return public_base(request)


# What a connector may do. Each person picks these per connector; their own
# role on a site still applies on top.
SCOPES = {
    "read": "See sites, schedules, rundowns and articles",
    "drafts": "Save new articles as drafts",
    "edit": "Change existing articles",
    "publish": "Publish and unpublish articles",
    "delete": "Move articles to the trash",
    "rundown": "Fill in show rundowns",
}
DEFAULT_SCOPES = ["read", "drafts"]


def _clean_scopes(scopes) -> list:
    if scopes is None:
        return list(DEFAULT_SCOPES)
    out = [s for s in SCOPES if s in set(scopes)]
    return out if "read" in out else ["read", *out]  # reading is needed for everything else


def token_scopes(doc: dict) -> list:
    return _clean_scopes(doc.get("scopes"))


class TokenCreate(BaseModel):
    name: Optional[str] = None
    days: Optional[int] = None  # how long the connector works; see TOKEN_DAYS
    scopes: Optional[list] = None
    sites: Optional[list] = None  # site slugs; empty or missing: every site you can reach


class TokenUpdate(BaseModel):
    name: Optional[str] = None
    scopes: Optional[list] = None
    sites: Optional[list] = None


# A connector works for a limited time; afterwards the user makes a new one.
TOKEN_DAYS = (30, 90, 365)
DEFAULT_TOKEN_DAYS = 90


@mcp_router.get("/tokens")
async def list_tokens(request: Request, current_user: dict = Depends(get_current_user)):
    tokens = await db.mcp_tokens.find(
        {"user_id": current_user["id"]}, {"_id": 0, "token_hash": 0}
    ).sort("created_at", -1).to_list(MAX_TOKENS_PER_USER)
    for t in tokens:
        t["scopes"] = token_scopes(t)
        t["sites"] = t.get("sites") or []
    return {"tokens": tokens, "endpoint": f"{_public_base(request)}/api/mcp",
            "scopes": [{"id": k, "label": v} for k, v in SCOPES.items()]}


@mcp_router.post("/tokens")
async def create_token(data: TokenCreate, request: Request, current_user: dict = Depends(get_current_user)):
    count = await db.mcp_tokens.count_documents({"user_id": current_user["id"]})
    if count >= MAX_TOKENS_PER_USER:
        raise HTTPException(status_code=400, detail="You already have 10 connectors. Remove one first.")
    days = data.days if data.days in TOKEN_DAYS else DEFAULT_TOKEN_DAYS
    now = datetime.now(timezone.utc)
    token = "clr_" + secrets.token_urlsafe(32)
    doc = {
        "id": str(uuid.uuid4()),
        "user_id": current_user["id"],
        "name": (data.name or "").strip()[:60] or "AI connector",
        "token_hash": _hash(token),
        "hint": token[-4:],
        "created_at": now.isoformat(),
        "expires_at": (now + timedelta(days=days)).isoformat(),
        "last_used_at": None,
        "scopes": _clean_scopes(data.scopes),
        "sites": await _clean_sites(current_user, data.sites),
    }
    await db.mcp_tokens.insert_one(dict(doc))
    base = _public_base(request)
    doc.pop("token_hash")
    # The token is only ever shown here; Clara stores a hash.
    return {**doc, "token": token, "url": f"{base}/api/mcp/c/{token}", "endpoint": f"{base}/api/mcp"}


ACTIVE_SECONDS = 120


@mcp_router.get("/status")
async def mcp_status(current_user: dict = Depends(get_current_user)):
    """For the header: is a connector set up, which apps use it, is one busy right now."""
    now = datetime.now(timezone.utc)
    tokens = await db.mcp_tokens.find(
        {"user_id": current_user["id"]}, {"_id": 0, "token_hash": 0}
    ).to_list(MAX_TOKENS_PER_USER)
    live = [t for t in tokens if not t.get("expires_at") or t["expires_at"] > now.isoformat()]
    recent = await db.mcp_activity.find({"user_id": current_user["id"]}, {"_id": 0}).sort("at", -1).to_list(8)
    since = (now - timedelta(seconds=ACTIVE_SECONDS)).isoformat()
    active = [r for r in recent if r["at"] >= since]
    clients = sorted({t.get("client") for t in live if t.get("client")})
    return {
        "enabled": bool(live),
        "clients": clients,
        "connectors": [{"id": t["id"], "name": t.get("name"), "client": t.get("client"), "last_used_at": t.get("last_used_at"),
                        "expires_at": t.get("expires_at")} for t in live],
        "active": bool(active),
        "active_client": active[0]["client"] if active else None,
        "recent": recent,
    }


@mcp_router.get("/activity")
async def mcp_activity(limit: int = 200, current_user: dict = Depends(get_current_user)):
    limit = max(1, min(limit, ACTIVITY_KEEP))
    items = await db.mcp_activity.find({"user_id": current_user["id"]}, {"_id": 0}).sort("at", -1).to_list(limit)
    return {"items": items}


async def _clean_sites(user: dict, slugs) -> list:
    if not slugs:
        return []
    mine = {s.get("slug") for s in await _sites_for(user)}
    return [x for x in dict.fromkeys(slugs) if x in mine]


@mcp_router.get("/sites")
async def connector_sites(current_user: dict = Depends(get_current_user)):
    """The sites a connector could be limited to (what you can reach yourself)."""
    return {"sites": [{"slug": s.get("slug"), "name": s.get("name"), "role": s.get("role")}
                      for s in sorted(await _sites_for(current_user), key=lambda x: (x.get("name") or "").lower())]}


@mcp_router.put("/tokens/{token_id}")
async def update_token(token_id: str, data: TokenUpdate, current_user: dict = Depends(get_current_user)):
    """Change what a connector may do. Takes effect on the AI app's next request."""
    doc = await db.mcp_tokens.find_one({"id": token_id, "user_id": current_user["id"]}, {"_id": 0, "token_hash": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="Connector not found")
    update = {}
    if data.scopes is not None:
        update["scopes"] = _clean_scopes(data.scopes)
    if data.sites is not None:
        update["sites"] = await _clean_sites(current_user, data.sites)
    if data.name is not None and data.name.strip():
        update["name"] = data.name.strip()[:60]
    if update:
        update["updated_at"] = datetime.now(timezone.utc).isoformat()
        await db.mcp_tokens.update_one({"id": token_id}, {"$set": update})
    doc.update(update)
    doc["scopes"] = token_scopes(doc)
    doc["sites"] = doc.get("sites") or []
    return doc


@mcp_router.delete("/tokens/{token_id}")
async def delete_token(token_id: str, current_user: dict = Depends(get_current_user)):
    res = await db.mcp_tokens.delete_one({"id": token_id, "user_id": current_user["id"]})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="Connector not found")
    return {"ok": True}


async def _user_for_token(token: str) -> Optional[dict]:
    found = await _token_and_user(token)
    return found[1] if found else None


async def _token_and_user(token: str):
    if not token or not token.startswith("clr_"):
        return None
    doc = await db.mcp_tokens.find_one({"token_hash": _hash(token)})
    if not doc:
        return None
    now = datetime.now(timezone.utc)
    if not doc.get("expires_at"):
        # Connectors made before tokens expired get the default lifetime from now on.
        doc["expires_at"] = (now + timedelta(days=DEFAULT_TOKEN_DAYS)).isoformat()
        await db.mcp_tokens.update_one({"id": doc["id"]}, {"$set": {"expires_at": doc["expires_at"]}})
    if doc["expires_at"] <= now.isoformat():
        return None
    user = await db.users.find_one({"id": doc["user_id"]}, {"_id": 0, "password_hash": 0})
    if not user or user.get("is_blocked"):
        return None
    # An AI connector can't be on the VPN. One of a network admin or Koodh Support works while a Noxdock colleague
    # stands behind the account; making one takes a session from Noxdock.
    from services import noxdock
    if noxdock.is_staff(user) and not user.get("noxdock_linked") and await noxdock.closed():
        return None
    await db.mcp_tokens.update_one(
        {"id": doc["id"]}, {"$set": {"last_used_at": datetime.now(timezone.utc).isoformat()}}
    )
    return doc, user


# ── Access helpers ───────────────────────────────────────────────────

async def _sites_for(user: dict) -> list:
    """Sites the person can reach (same rule as the rest of Clara), limited to
    the sites chosen on the connector when it is limited."""
    from services.site_scope import admin_environment_ids, is_network_admin, site_roles
    fields = {"_id": 0, "id": 1, "name": 1, "slug": 1, "site_type": 1, "enabled_features": 1, "environment_id": 1}
    roles = await site_roles(user["id"])
    if is_network_admin(user):
        env_ids = await admin_environment_ids(user)
        q = {} if env_ids is None else {"$or": [{"environment_id": {"$in": env_ids}}, {"id": {"$in": list(roles)}}]}
        sites = await db.main_sites.find(q, fields).to_list(500)
        in_scope = lambda s: env_ids is None or s.get("environment_id") in env_ids  # noqa: E731
        out = [{**s, "role": "admin" if in_scope(s) else roles.get(s["id"], "viewer")} for s in sites]
    else:
        if not roles:
            return []
        sites = await db.main_sites.find({"id": {"$in": list(roles)}}, fields).to_list(500)
        out = [{**s, "role": roles.get(s["id"]) or "viewer"} for s in sites]
    limit = user.get("_mcp_sites") or []
    return [s for s in out if s.get("slug") in limit] if limit else out


async def _site(user: dict, ref: str) -> dict:
    ref = (ref or "").strip().lower()
    if not ref:
        raise ToolError("Pass a site slug. Call list_sites to see them.")
    for s in await _sites_for(user):
        if ref in ((s.get("slug") or "").lower(), s["id"].lower(), (s.get("name") or "").lower()):
            return s
    raise ToolError(f"No site '{ref}' that you have access to. Call list_sites to see them.")


def _text(html: str, limit: int = 0) -> str:
    out = re.sub(r"<(br|/p|/h\d|/li)\s*/?>", "\n", html or "", flags=re.I)
    out = re.sub(r"<[^>]+>", "", out)
    out = re.sub(r"&nbsp;", " ", out)
    out = re.sub(r"[ \t]+", " ", out)
    out = re.sub(r"\n\s*\n+", "\n\n", out).strip()
    return out[:limit] + "…" if limit and len(out) > limit else out


def _paragraphs(text: str) -> str:
    """Article text from an AI app, as the editor (TinyMCE) would store it.

    HTML stays HTML. Anything else is read as Markdown: **bold**, *italic*,
    ~~strike~~, <u>underline</u>, ## headings, lists, > quotes and [links](url);
    blank lines make paragraphs. The result is cleaned like every article body.
    """
    from services.html_clean import clean_html
    text = text or ""
    if not re.search(r"<\s*(p|h[1-6]|ul|ol|div|table|blockquote)\b", text, re.I):
        from markdown_it import MarkdownIt
        md = MarkdownIt("commonmark", {"html": True, "linkify": False, "breaks": True}).enable("strikethrough")
        text = md.render(text)
    html = clean_html(text) or ""
    # Editor style: strong/em, and links open in a new tab like the editor's default.
    html = re.sub(r"<a (?![^>]*target=)", '<a target="_blank" ', html)
    return html.strip()


class ToolError(Exception):
    pass


# ── Rundowns ─────────────────────────────────────────────────────────
# Same rules as the show page: site editors and admins, or a member /
# presenter of that show, may change its rundown.

RUNDOWN_TYPES = ("talk", "music", "item", "ad")


async def _show(user: dict, args: dict) -> tuple:
    site = await _site(user, args.get("site"))
    show = await db.shows.find_one({"id": (args.get("show_id") or "").strip(), "main_site_id": site["id"]}, {"_id": 0})
    if not show:
        raise ToolError("Show not found on that site. get_schedule lists the shows with their id.")
    return site, show


def _may_edit_rundown(user: dict, site: dict, show: dict) -> bool:
    if site.get("role") in EDIT_ROLES:
        return True
    return user["id"] in (show.get("members") or []) or user["id"] in (show.get("presenter_ids") or [])


async def _rundown_items(show_id: str) -> list:
    return await db.rundown_items.find({"show_id": show_id}, {"_id": 0}).sort("order", 1).to_list(1000)


def _rundown_out(show: dict, items: list) -> dict:
    return {
        "show": {"id": show["id"], "title": show.get("title"), "date": show.get("date"),
                 "start": show.get("start_time"), "end": show.get("end_time")},
        "items": [
            {"id": i["id"], "position": n + 1, "type": i.get("type"), "title": i.get("title"),
             "duration": i.get("duration") or "", "notes": _text(i.get("notes") or "", 4000)}
            for n, i in enumerate(items)
        ],
    }


def _clean_item(raw: dict, partial: bool = False) -> dict:
    out = {}
    if not partial or raw.get("type") is not None:
        t = (raw.get("type") or "talk").strip().lower()
        if t not in RUNDOWN_TYPES:
            raise ToolError(f"type must be one of: {', '.join(RUNDOWN_TYPES)}")
        out["type"] = t
    if not partial or raw.get("title") is not None:
        title = (raw.get("title") or "").strip()
        if not title:
            raise ToolError("Every rundown item needs a title.")
        out["title"] = title[:300]
    if not partial or raw.get("notes") is not None:
        out["notes"] = (raw.get("notes") or "").strip()[:20000]
    if not partial or raw.get("duration") is not None:
        d = (raw.get("duration") or "").strip()
        if d and not re.match(r"^\d{1,3}(:[0-5]\d){0,2}$", d):
            raise ToolError("duration looks like 3:30 (minutes:seconds) or 1:05:00.")
        out["duration"] = d
    return out


async def _attribution(user: dict) -> dict:
    from routers.shows import _get_user_attribution
    return await _get_user_attribution(user)


async def _broadcast(show_id: str, event: dict):
    try:
        from services.websocket import ws_manager
        await ws_manager.broadcast(f"show_{show_id}", event)
    except Exception:
        log.warning("Could not broadcast rundown change", exc_info=True)


async def tool_get_rundown(user: dict, args: dict) -> Any:
    _, show = await _show(user, args)
    return _rundown_out(show, await _rundown_items(show["id"]))


async def _editable_show(user: dict, args: dict) -> tuple:
    site, show = await _show(user, args)
    if not _may_edit_rundown(user, site, show):
        raise ToolError("You can't change this show's rundown (editors, admins and the show's own team only).")
    return site, show


async def tool_add_rundown_items(user: dict, args: dict) -> Any:
    _, show = await _editable_show(user, args)
    raw = args.get("items")
    if not isinstance(raw, list) or not raw:
        raise ToolError("Pass items: a list of {type, title, duration, notes}.")
    if len(raw) > 100:
        raise ToolError("At most 100 items at once.")
    clean = [_clean_item(r if isinstance(r, dict) else {}) for r in raw]
    items = await _rundown_items(show["id"])
    pos = args.get("position")
    at = len(items) if not pos else max(0, min(int(pos) - 1, len(items)))
    who = await _attribution(user)
    now = datetime.now(timezone.utc).isoformat()
    new = [{"id": str(uuid.uuid4()), "show_id": show["id"], **c, "created_at": now,
            "created_by": who, "last_edited_by": who, "created_via": "mcp"} for c in clean]
    ordered = items[:at] + new + items[at:]
    if new:
        await db.rundown_items.insert_many([{**d, "order": ordered.index(d)} for d in new])
    for n, i in enumerate(ordered):
        if i not in new and i.get("order") != n:
            await db.rundown_items.update_one({"id": i["id"]}, {"$set": {"order": n}})
    final = await _rundown_items(show["id"])
    for d in new:
        await _broadcast(show["id"], {"type": "item_created", "item": next(x for x in final if x["id"] == d["id"]), "user": who})
    await _broadcast(show["id"], {"type": "items_reordered", "item_ids": [x["id"] for x in final], "items": final, "user": who})
    return {"added": len(new), **_rundown_out(show, final)}


async def tool_update_rundown_item(user: dict, args: dict) -> Any:
    _, show = await _editable_show(user, args)
    item = await db.rundown_items.find_one({"id": args.get("item_id"), "show_id": show["id"]}, {"_id": 0})
    if not item:
        raise ToolError("Rundown item not found. get_rundown lists the items with their id.")
    change = _clean_item(args, partial=True)
    if not change:
        raise ToolError("Nothing to change: pass type, title, duration or notes.")
    who = await _attribution(user)
    await db.rundown_items.update_one({"id": item["id"]}, {"$set": {**change, "last_edited_by": who}})
    updated = await db.rundown_items.find_one({"id": item["id"]}, {"_id": 0})
    await _broadcast(show["id"], {"type": "item_updated", "item": updated, "user": who})
    return _rundown_out(show, await _rundown_items(show["id"]))


async def tool_move_rundown_item(user: dict, args: dict) -> Any:
    _, show = await _editable_show(user, args)
    items = await _rundown_items(show["id"])
    item = next((i for i in items if i["id"] == args.get("item_id")), None)
    if not item:
        raise ToolError("Rundown item not found. get_rundown lists the items with their id.")
    try:
        to = int(args.get("position"))
    except (TypeError, ValueError):
        raise ToolError("position is the new place in the rundown, starting at 1.")
    rest = [i for i in items if i["id"] != item["id"]]
    rest.insert(max(0, min(to - 1, len(rest))), item)
    for n, i in enumerate(rest):
        if i.get("order") != n:
            await db.rundown_items.update_one({"id": i["id"]}, {"$set": {"order": n}})
    final = await _rundown_items(show["id"])
    await _broadcast(show["id"], {"type": "items_reordered", "item_ids": [x["id"] for x in final], "items": final,
                                  "user": {"id": user["id"], "name": user.get("name")}})
    return _rundown_out(show, final)


async def tool_delete_rundown_item(user: dict, args: dict) -> Any:
    _, show = await _editable_show(user, args)
    res = await db.rundown_items.delete_one({"id": args.get("item_id"), "show_id": show["id"]})
    if not res.deleted_count:
        raise ToolError("Rundown item not found. get_rundown lists the items with their id.")
    left = await _rundown_items(show["id"])
    for n, i in enumerate(left):  # close the gap
        if i.get("order") != n:
            await db.rundown_items.update_one({"id": i["id"]}, {"$set": {"order": n}})
    await _broadcast(show["id"], {"type": "item_deleted", "item_id": args.get("item_id"),
                                  "user": {"id": user["id"], "name": user.get("name")}})
    return _rundown_out(show, await _rundown_items(show["id"]))



# ── Tools ────────────────────────────────────────────────────────────

async def tool_list_sites(user: dict, args: dict) -> Any:
    sites = await _sites_for(user)
    return [
        {"slug": s.get("slug"), "name": s.get("name"), "type": s.get("site_type"), "your_role": s.get("role")}
        for s in sorted(sites, key=lambda x: (x.get("name") or "").lower())
    ]


async def tool_get_schedule(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    raw = args.get("date") or datetime.now(LOCAL_TZ).date().isoformat()
    try:
        start = date.fromisoformat(raw)
    except ValueError:
        raise ToolError("date must look like 2026-12-07")
    days = max(1, min(int(args.get("days") or 1), 14))
    end = start + timedelta(days=days - 1)
    shows = await db.shows.find(
        {"main_site_id": site["id"], "date": {"$gte": start.isoformat(), "$lte": end.isoformat()}},
        {"_id": 0},
    ).to_list(2000)
    shows.sort(key=lambda s: (s.get("date", ""), s.get("start_time", "")))
    ids = sorted({pid for s in shows for pid in (s.get("presenter_ids") or [])})
    names = {}
    if ids:
        async for u in db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "name": 1}):
            names[u["id"]] = u.get("name", "")
    return {
        "site": site.get("name"),
        "from": start.isoformat(),
        "to": end.isoformat(),
        "shows": [
            {
                "id": s.get("id"),
                "title": s.get("title"),
                "date": s.get("date"),
                "start": s.get("start_time"),
                "end": s.get("end_time"),
                "presenters": [names[p] for p in (s.get("presenter_ids") or []) if names.get(p)],
                "description": _text(s.get("description") or "", 300) or None,
            }
            for s in shows
        ],
    }


async def tool_search_content(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    query = {"main_site_id": site["id"], "deleted_at": {"$exists": False}}
    if args.get("status"):
        query["status"] = args["status"]
    if args.get("query"):
        rx = {"$regex": re.escape(args["query"]), "$options": "i"}
        query["$or"] = [{"title": rx}, {"excerpt": rx}, {"body": rx}]
    limit = max(1, min(int(args.get("limit") or 20), 50))
    items = await db.content_items.find(
        query, {"_id": 0, "id": 1, "title": 1, "status": 1, "excerpt": 1, "updated_at": 1, "published_at": 1}
    ).sort("updated_at", -1).to_list(limit)
    return [
        {
            "id": i["id"],
            "title": i.get("title"),
            "status": i.get("status"),
            "updated_at": i.get("updated_at"),
            "published_at": i.get("published_at"),
            "excerpt": _text(i.get("excerpt") or "", 240) or None,
        }
        for i in items
    ]


async def tool_get_article(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    item = await db.content_items.find_one(
        {"id": args.get("id"), "main_site_id": site["id"], "deleted_at": {"$exists": False}}, {"_id": 0}
    )
    if not item:
        raise ToolError("Article not found on that site.")
    return {
        "id": item["id"],
        "title": item.get("title"),
        "status": item.get("status"),
        "approval_status": item.get("approval_status"),
        "excerpt": _text(item.get("excerpt") or ""),
        "body": _text(item.get("body") or "", 20000),
        # With its formatting, to change it without losing bold, links, headings...
        "body_html": (item.get("body") or "")[:60000],
        "link": item.get("wp_permalink") or item.get("external_url") or None,
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
    }


async def _categories(site: dict) -> list:
    return await db.categories.find({"main_site_id": site["id"]}, {"_id": 0, "id": 1, "name": 1, "slug": 1}).sort("name", 1).to_list(200)


async def _category_id(site: dict, ref) -> Optional[str]:
    """A category by name, slug or id on this site; '' clears it."""
    ref = (ref or "").strip()
    if not ref:
        return None
    cats = await _categories(site)
    low = ref.lower()
    for c in cats:
        if low in ((c.get("id") or "").lower(), (c.get("slug") or "").lower(), (c.get("name") or "").lower()):
            return c["id"]
    names = ", ".join(c.get("name") or c.get("slug") for c in cats) or "none yet"
    raise ToolError(f"No category '{ref}' on this site. Categories: {names}.")


async def tool_list_categories(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    return [{"name": c.get("name"), "slug": c.get("slug")} for c in await _categories(site)]


async def tool_create_draft(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    if site.get("role") not in EDIT_ROLES:
        raise ToolError("Your role on this site can't create articles.")
    title = (args.get("title") or "").strip()
    if not title:
        raise ToolError("A title is required.")
    now = datetime.now(timezone.utc).isoformat()
    image_url = (args.get("image_url") or "").strip()
    if image_url and not re.match(r"^https://[^\s]+$", image_url):
        raise ToolError("image_url must be an https:// link to the photo.")
    category_id = await _category_id(site, args.get("category"))
    doc = {
        "id": str(uuid.uuid4()),
        "title": title[:300],
        "type": "text",
        "body": _paragraphs(args.get("body") or ""),
        "excerpt": (args.get("excerpt") or "").strip()[:600],
        "external_url": "",
        "category_id": category_id,
        "status": "draft",
        "team_id": user.get("team_id", ""),
        "main_site_id": site["id"],
        "created_by": user["id"],
        "created_via": "mcp",
        "created_at": now,
        "updated_at": now,
    }
    if image_url:
        doc["featured_image"] = {
            "url": image_url, "s3_url": image_url, "file_name": image_url.rsplit("/", 1)[-1][:200],
            "photo_credit": (args.get("image_credit") or "").strip()[:200],
        }
    await db.content_items.insert_one(dict(doc))
    base = os.environ.get("PUBLIC_APP_URL") or os.environ.get("REACT_APP_BACKEND_URL") or ""
    return {
        "id": doc["id"],
        "status": "draft",
        "open_in_clara": f"{base.rstrip('/')}/{site.get('slug')}/content/{doc['id']}" if base else None,
        "note": "Saved as a draft. Someone still has to review and publish it in Clara.",
    }


PUBLISH_ROLES = {"admin", "news_admin"}


async def tool_publish_article(user: dict, args: dict) -> Any:
    """Put an article live on the site (Clara News API), like Publish in Clara."""
    from routers.content import _content_has_any_image, _content_has_missing_image_attribution
    site = await _site(user, args.get("site"))
    if site.get("role") not in PUBLISH_ROLES:
        raise ToolError("Only site admins and news admins can publish. Save it as a draft and ask one of them.")
    item = await db.content_items.find_one({"id": args.get("id"), "main_site_id": site["id"], "deleted_at": None})
    if not item:
        raise ToolError("Article not found on this site.")
    if item.get("status") == "published":
        return {"id": item["id"], "status": "published", "note": "It was already published."}
    if not await _content_has_any_image(item):
        raise ToolError("Add a featured image first: create_draft with image_url and image_credit, or add one in Clara.")
    if _content_has_missing_image_attribution(item):
        raise ToolError("An image in this article has no photo credit. Add the credit in Clara (Image rights) first.")
    now = datetime.now(timezone.utc).isoformat()
    update = {"status": "published", "published_at": now, "clara_published_at": now, "updated_at": now,
              "published_via": "mcp", "published_by": user["id"]}
    if item.get("approval_status") != "approved":
        # Publishing is approving: only people who may approve get here.
        update.update(approval_status="approved", approved_by=user["id"], approved_at=now,
                      approval_notes="Approved and published through an AI connector")
    if not item.get("slug"):
        update["slug"] = re.sub(r"[^a-z0-9]+", "-", (item.get("title") or item["id"]).lower()).strip("-") or item["id"]
    await db.content_items.update_one({"id": item["id"]}, {"$set": update})
    base = os.environ.get("PUBLIC_APP_URL") or os.environ.get("REACT_APP_BACKEND_URL") or ""
    return {
        "id": item["id"], "status": "published", "published_at": now,
        "public_api": f"/api/news/articles/{update.get('slug') or item.get('slug')}",
        "open_in_clara": f"{base.rstrip('/')}/{site.get('slug')}/content/{item['id']}" if base else None,
    }


async def _article(site: dict, article_id) -> dict:
    item = await db.content_items.find_one(
        {"id": article_id, "main_site_id": site["id"], "deleted_at": {"$exists": False}})
    if not item:
        raise ToolError("Article not found on this site.")
    return item


async def tool_update_article(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    if site.get("role") not in EDIT_ROLES:
        raise ToolError("Your role on this site can't change articles.")
    item = await _article(site, args.get("id"))
    if item.get("status") == "published" and "publish" not in args.get("_scopes", []):
        raise ToolError("This article is live. Changing live articles needs the 'Publish' permission on this connector.")
    update = {}
    if args.get("title") is not None:
        if not args["title"].strip():
            raise ToolError("The title can't be empty.")
        update["title"] = args["title"].strip()[:300]
    if args.get("body") is not None:
        update["body"] = _paragraphs(args["body"])
    if args.get("excerpt") is not None:
        update["excerpt"] = args["excerpt"].strip()[:600]
    if args.get("image_url") is not None:
        url = args["image_url"].strip()
        if url and not re.match(r"^https://[^\s]+$", url):
            raise ToolError("image_url must be an https:// link to the photo.")
        fi = dict(item.get("featured_image") or {}) if url else {}
        if url:
            fi.pop("file_storage_key", None)
            fi.update(url=url, s3_url=url, file_name=url.rsplit("/", 1)[-1][:200], photo_credit=(args.get("image_credit") or fi.get("photo_credit") or "").strip()[:200])
        update["featured_image"] = fi or None
    elif args.get("image_credit") is not None and isinstance(item.get("featured_image"), dict):
        update["featured_image.photo_credit"] = args["image_credit"].strip()[:200]
    if args.get("category") is not None:
        update["category_id"] = await _category_id(site, args["category"])
        if update["category_id"] != item.get("category_id"):
            update.update(is_pinned=None, pinned_at=None)  # a pin belongs to one category (None sorts as unpinned)
    if not update:
        raise ToolError("Nothing to change: pass title, body, excerpt, category, image_url or image_credit.")
    update.update(updated_at=datetime.now(timezone.utc).isoformat(), last_edited_by=user["id"], last_edited_via="mcp")
    await db.content_items.update_one({"id": item["id"]}, {"$set": update})
    return {"id": item["id"], "status": item.get("status"), "changed": [k.split(".")[0] for k in update
                                                                      if k not in ("updated_at", "last_edited_by", "last_edited_via", "is_pinned", "pinned_at")]}


STYLE_TAGS = {"bold": "strong", "italic": "em", "underline": "u", "strike": "s", "link": "a"}


def _wrap_phrase(html: str, phrase: str, open_tag: str, close_tag: str, every: bool) -> tuple:
    """Wrap a phrase where it appears in the text (never inside a tag)."""
    parts = re.split(r"(<[^>]+>)", html)
    done = 0
    for n, part in enumerate(parts):
        if not part or part.startswith("<"):
            continue
        if phrase in part and (every or done == 0):
            count = part.count(phrase) if every else 1
            parts[n] = part.replace(phrase, f"{open_tag}{phrase}{close_tag}", count)
            done += count
            if not every:
                break
    return "".join(parts), done


async def tool_format_article_text(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    if site.get("role") not in EDIT_ROLES:
        raise ToolError("Your role on this site can't change articles.")
    item = await _article(site, args.get("id"))
    if item.get("status") == "published" and "publish" not in args.get("_scopes", []):
        raise ToolError("This article is live. Changing live articles needs the 'Publish' permission on this connector.")
    phrase = args.get("text") or ""
    if not phrase.strip():
        raise ToolError("Pass text: the exact words to format, as they appear in the article.")
    styles = args.get("styles") or ([args["style"]] if args.get("style") else [])
    bad = [x for x in styles if x not in STYLE_TAGS]
    if not styles or bad:
        raise ToolError("styles: one or more of bold, italic, underline, strike, link.")
    open_tag = close_tag = ""
    for st in styles:
        tag = STYLE_TAGS[st]
        if tag == "a":
            url = (args.get("url") or "").strip()
            if not re.match(r"^(https?://|mailto:)[^\s\"<>]+$", url):
                raise ToolError("A link needs url: an https:// (or mailto:) address.")
            open_tag += f'<a href="{url}" target="_blank" rel="noopener noreferrer">'
        else:
            open_tag += f"<{tag}>"
        close_tag = f"</{tag}>" + close_tag
    from html import escape
    body = item.get("body") or ""
    html, n = _wrap_phrase(body, escape(phrase, quote=False), open_tag, close_tag, bool(args.get("all")))
    if not n:
        raise ToolError("Those exact words aren't in the article text (or they cross other formatting). "
                        "Check get_article's body_html, or rewrite the passage with update_article.")
    from services.html_clean import clean_html
    await db.content_items.update_one({"id": item["id"]}, {"$set": {
        "body": clean_html(html), "updated_at": datetime.now(timezone.utc).isoformat(),
        "last_edited_by": user["id"], "last_edited_via": "mcp"}})
    return {"id": item["id"], "formatted": n, "styles": styles}


async def tool_unpublish_article(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    if site.get("role") not in PUBLISH_ROLES:
        raise ToolError("Only site admins and news admins can unpublish.")
    item = await _article(site, args.get("id"))
    if item.get("status") != "published":
        return {"id": item["id"], "status": item.get("status"), "note": "It wasn't published."}
    now = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one({"id": item["id"]}, {"$set": {"status": "ready", "updated_at": now, "unpublished_at": now, "unpublished_by": user["id"]}})
    return {"id": item["id"], "status": "ready", "note": "Taken offline; it's back in the library as ready."}


async def tool_delete_article(user: dict, args: dict) -> Any:
    site = await _site(user, args.get("site"))
    if site.get("role") not in EDIT_ROLES:
        raise ToolError("Your role on this site can't delete articles.")
    item = await _article(site, args.get("id"))
    if item.get("status") == "published" and "publish" not in args.get("_scopes", []):
        raise ToolError("This article is live. Deleting live articles also needs the 'Publish' permission on this connector.")
    now = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one({"id": item["id"]}, {"$set": {
        "deleted_at": now, "deleted_by": user["id"], "deleted_via": "mcp", "updated_at": now}})
    wp = await db.content_item_publishes.count_documents({"content_item_id": item["id"]})
    note = "Moved to the trash. It can be restored from Trash in Clara."
    if wp:
        note += " It was also posted to WordPress; remove it there in Clara if needed."
    return {"id": item["id"], "title": item.get("title"), "status": "in_trash", "note": note}


SITE_ARG = {"type": "string", "description": "Site slug from list_sites, e.g. 'grk'"}

TOOLS = {
    "list_sites": {
        "fn": tool_list_sites,
        "scope": "read",
        "description": "List the Clara sites you have access to, with your role on each.",
        "inputSchema": {"type": "object", "properties": {}},
        "readOnly": True,
    },
    "get_schedule": {
        "fn": tool_get_schedule,
        "scope": "read",
        "description": "Shows on a site's schedule for a day, or a few days from that day.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG,
                "date": {"type": "string", "description": "YYYY-MM-DD. Defaults to today (Brussels time)."},
                "days": {"type": "integer", "minimum": 1, "maximum": 14, "description": "Number of days, default 1"},
            },
            "required": ["site"],
        },
        "readOnly": True,
    },
    "search_content": {
        "fn": tool_search_content,
        "scope": "read",
        "description": "Search articles in a site's content library, newest first.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG,
                "query": {"type": "string", "description": "Words to look for in title, intro or text"},
                "status": {"type": "string", "enum": ["draft", "ready", "published"]},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50},
            },
            "required": ["site"],
        },
        "readOnly": True,
    },
    "get_article": {
        "fn": tool_get_article,
        "scope": "read",
        "description": "Read one article from the content library, including its full text.",
        "inputSchema": {
            "type": "object",
            "properties": {"site": SITE_ARG, "id": {"type": "string", "description": "Article id from search_content"}},
            "required": ["site", "id"],
        },
        "readOnly": True,
    },
    "list_categories": {
        "fn": tool_list_categories,
        "scope": "read",
        "description": "The article categories of a site (e.g. a show or news section), to use with create_draft or update_article.",
        "inputSchema": {"type": "object", "properties": {"site": SITE_ARG}, "required": ["site"]},
        "readOnly": True,
    },
    "create_draft": {
        "fn": tool_create_draft,
        "scope": "drafts",
        "description": "Save a new article as a draft in a site's content library. It is not published.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG,
                "title": {"type": "string"},
                "body": {"type": "string", "description": "Article text. Markdown works: **bold**, *italic*, <u>underline</u>, ~~strike~~, ## heading, - list, > quote, [link](https://…); blank line = new paragraph. Or HTML."},
                "excerpt": {"type": "string", "description": "Short intro shown in lists and previews"},
                "image_url": {"type": "string", "description": "Optional https link to the featured photo (needed to publish)"},
                "image_credit": {"type": "string", "description": "Photo credit / source for that photo (needed to publish)"},
                "category": {"type": "string", "description": "Category name or slug from list_categories (optional)"},
            },
            "required": ["site", "title", "body"],
        },
        "readOnly": False,
    },
    "update_article": {
        "fn": tool_update_article,
        "description": "Change an existing article: title, text, intro, category and/or featured photo. Only pass what changes. "
                       "A live article changes on the site right away.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG, "id": {"type": "string"},
                "title": {"type": "string"}, "body": {"type": "string", "description": "Replaces the whole text. " + "Article text. Markdown works: **bold**, *italic*, <u>underline</u>, ~~strike~~, ## heading, - list, > quote, [link](https://…); blank line = new paragraph. Or HTML."[1:-1]},
                "excerpt": {"type": "string"}, "image_url": {"type": "string", "description": "https link, or empty to remove"},
                "image_credit": {"type": "string"},
                "category": {"type": "string", "description": "Category name or slug from list_categories; empty to remove it"},
            },
            "required": ["site", "id"],
        },
        "readOnly": False,
        "scope": "edit",
    },
    "format_article_text": {
        "fn": tool_format_article_text,
        "scope": "edit",
        "description": "Make words in an article bold, italic, underlined, struck through or a link, like the editor's toolbar. "
                       "Give the exact words as they appear; the first match is formatted unless all is true.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG, "id": {"type": "string"},
                "text": {"type": "string", "description": "The exact words to format"},
                "styles": {"type": "array", "items": {"type": "string", "enum": ["bold", "italic", "underline", "strike", "link"]}},
                "url": {"type": "string", "description": "For a link: the https:// address"},
                "all": {"type": "boolean", "description": "Every match instead of the first"},
            },
            "required": ["site", "id", "text", "styles"],
        },
        "readOnly": False,
    },
    "unpublish_article": {
        "fn": tool_unpublish_article,
        "description": "Take a published article offline (it stays in the library). Only when the user asks.",
        "inputSchema": {"type": "object", "properties": {"site": SITE_ARG, "id": {"type": "string"}}, "required": ["site", "id"]},
        "readOnly": False,
        "scope": "publish",
    },
    "delete_article": {
        "fn": tool_delete_article,
        "description": "Move an article to the trash (restorable in Clara). Only when the user asks to delete it.",
        "inputSchema": {"type": "object", "properties": {"site": SITE_ARG, "id": {"type": "string"}}, "required": ["site", "id"]},
        "readOnly": False,
        "destructive": True,
        "scope": "delete",
    },
    "get_rundown": {
        "fn": tool_get_rundown,
        "scope": "read",
        "description": "Read a show's rundown (running order): every item with its id, position, type, title, duration and notes.",
        "inputSchema": {"type": "object", "properties": {"site": SITE_ARG, "show_id": {"type": "string", "description": "Show id from get_schedule"}}, "required": ["site", "show_id"]},
        "readOnly": True,
    },
    "add_rundown_items": {
        "fn": tool_add_rundown_items,
        "scope": "rundown",
        "description": "Add one or more items to a show's rundown, at the end or from a given position. "
                       "Site editors and admins, or the show's own team.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG, "show_id": {"type": "string", "description": "Show id from get_schedule"},
                "items": {"type": "array", "minItems": 1, "maxItems": 100, "items": {
                    "type": "object", "properties": {"type": {"type": "string", "enum": ["talk", "music", "item", "ad"], "description": "talk = spoken segment, music = song or jingle, ad = ad break, item = anything else"},
                "title": {"type": "string"},
                "duration": {"type": "string", "description": "Length as m:ss, e.g. 3:30"},
                "notes": {"type": "string", "description": "Script or notes for the presenter"},}, "required": ["title"]}},
                "position": {"type": "integer", "minimum": 1, "description": "Insert from this place (1 = top). Default: at the end."},
            },
            "required": ["site", "show_id", "items"],
        },
        "readOnly": False,
    },
    "update_rundown_item": {
        "fn": tool_update_rundown_item,
        "scope": "rundown",
        "description": "Change one rundown item. Only pass what changes.",
        "inputSchema": {
            "type": "object",
            "properties": {"site": SITE_ARG, "show_id": {"type": "string", "description": "Show id from get_schedule"}, "item_id": {"type": "string"}, "type": {"type": "string", "enum": ["talk", "music", "item", "ad"], "description": "talk = spoken segment, music = song or jingle, ad = ad break, item = anything else"},
                "title": {"type": "string"},
                "duration": {"type": "string", "description": "Length as m:ss, e.g. 3:30"},
                "notes": {"type": "string", "description": "Script or notes for the presenter"},},
            "required": ["site", "show_id", "item_id"],
        },
        "readOnly": False,
    },
    "move_rundown_item": {
        "fn": tool_move_rundown_item,
        "scope": "rundown",
        "description": "Move a rundown item to another place in the running order.",
        "inputSchema": {
            "type": "object",
            "properties": {"site": SITE_ARG, "show_id": {"type": "string", "description": "Show id from get_schedule"}, "item_id": {"type": "string"},
                           "position": {"type": "integer", "minimum": 1, "description": "New place, 1 = top"}},
            "required": ["site", "show_id", "item_id", "position"],
        },
        "readOnly": False,
    },
    "delete_rundown_item": {
        "fn": tool_delete_rundown_item,
        "scope": "rundown",
        "description": "Remove an item from a show's rundown. Only when the user asks.",
        "inputSchema": {"type": "object", "properties": {"site": SITE_ARG, "show_id": {"type": "string", "description": "Show id from get_schedule"}, "item_id": {"type": "string"}},
                        "required": ["site", "show_id", "item_id"]},
        "readOnly": False,
        "destructive": True,
    },
    "publish_article": {
        "fn": tool_publish_article,
        "scope": "publish",
        "description": "Publish an article so it goes live on the site. Site admins and news admins only; "
                       "needs a featured image with a photo credit. Only when the user asks to publish.",
        "inputSchema": {
            "type": "object",
            "properties": {"site": SITE_ARG, "id": {"type": "string", "description": "Article id (from create_draft or search_content)"}},
            "required": ["site", "id"],
        },
        "readOnly": False,
    },
}


def _tool_list(scopes=None) -> list:
    out = []
    for name, t in TOOLS.items():
        if scopes is not None and t["scope"] not in scopes:
            continue
        out.append({
            "name": name,
            "description": t["description"],
            "inputSchema": t["inputSchema"],
            "annotations": {"readOnlyHint": t["readOnly"], "destructiveHint": bool(t.get("destructive")),
                            "openWorldHint": name == "publish_article"},
        })
    return out


# ── JSON-RPC ─────────────────────────────────────────────────────────

def _error(id_, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}}


def client_label(name: str = "", agent: str = "") -> str:
    """Which AI app is calling: from clientInfo.name or the User-Agent."""
    text = f"{name} {agent}".lower()
    if "claude" in text or "anthropic" in text:
        return "Claude"
    if "openai" in text or "chatgpt" in text:
        return "ChatGPT"
    return (name or "").strip()[:40] or "AI app"


def _summary(tool: str, args: dict) -> str:
    """A short, human line of what was asked, for the header and the log."""
    a = args or {}
    site = a.get("site")
    parts = {
        "list_sites": "Listed your sites",
        "get_schedule": f"Schedule of {site} for {a.get('date') or 'today'}" + (f" (+{a['days'] - 1} days)" if (a.get("days") or 1) > 1 else ""),
        "search_content": f"Searched {site}" + (f" for “{a['query']}”" if a.get("query") else "") + (f" ({a['status']})" if a.get("status") else ""),
        "get_article": f"Read an article on {site}",
        "create_draft": f"Saved a draft on {site}: “{(a.get('title') or '')[:80]}”",
        "publish_article": f"Published an article on {site}",
        "get_rundown": f"Read a rundown on {site}",
        "add_rundown_items": f"Added {len(a.get('items') or [])} rundown item(s) on {site}",
        "update_rundown_item": f"Changed a rundown item on {site}",
        "move_rundown_item": f"Moved a rundown item on {site}",
        "delete_rundown_item": f"Removed a rundown item on {site}",
    }
    return parts.get(tool) or tool


ACTIVITY_KEEP = 500


async def _log_activity(user: dict, token_doc: dict, client: str, tool: str, args: dict, ok: bool, error: str, ms: int, result: Any):
    safe_args = {k: (v[:200] + "…" if isinstance(v, str) and len(v) > 200 else v) for k, v in (args or {}).items()}
    doc = {
        "id": str(uuid.uuid4()), "user_id": user["id"], "token_id": token_doc.get("id"),
        "token_name": token_doc.get("name"), "client": client, "tool": tool,
        "summary": _summary(tool, args), "args": safe_args, "ok": ok, "error": error[:300] if error else None,
        "ms": ms, "at": datetime.now(timezone.utc).isoformat(),
    }
    if isinstance(result, dict) and result.get("id"):
        doc["article_id"] = result["id"]
    try:
        await db.mcp_activity.insert_one(doc)
        if await db.mcp_activity.count_documents({"user_id": user["id"]}) > ACTIVITY_KEEP + 50:
            old = await db.mcp_activity.find({"user_id": user["id"]}, {"_id": 0, "id": 1}).sort("at", -1).skip(ACTIVITY_KEEP).to_list(1000)
            await db.mcp_activity.delete_many({"id": {"$in": [o["id"] for o in old]}})
    except Exception:
        log.warning("Could not log MCP activity", exc_info=True)


async def _handle(user: dict, msg: dict, ctx: Optional[dict] = None) -> Optional[dict]:
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or "method" not in msg:
        return _error(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid request")
    method, id_, params = msg["method"], msg.get("id"), msg.get("params") or {}
    is_notification = "id" not in msg

    ctx = ctx or {}
    if method == "initialize":
        info = params.get("clientInfo") or {}
        label = client_label(info.get("name", ""), ctx.get("agent", ""))
        ctx["client"] = label
        if ctx.get("token"):
            await db.mcp_tokens.update_one({"id": ctx["token"]["id"]}, {"$set": {
                "client": label, "client_name": (info.get("name") or "")[:60], "client_version": (info.get("version") or "")[:30],
                "client_seen_at": datetime.now(timezone.utc).isoformat()}})
        asked = params.get("protocolVersion")
        version = asked if asked in PROTOCOL_VERSIONS else PROTOCOL_VERSIONS[0]
        result = {
            "protocolVersion": version,
            "capabilities": {"tools": {"listChanged": False}},
            "serverInfo": SERVER_INFO,
            "instructions": INSTRUCTIONS,
        }
    elif method == "ping":
        result = {}
    elif method == "tools/list":
        result = {"tools": _tool_list(ctx.get("scopes"))}
    elif method == "tools/call":
        tool = TOOLS.get(params.get("name"))
        if not tool:
            return _error(id_, -32602, f"Unknown tool: {params.get('name')}")
        scopes = ctx.get("scopes")
        if scopes is not None and tool["scope"] not in scopes:
            msg = (f"This Clara connector isn't allowed to do that ({SCOPES[tool['scope']].lower()}). "
                   "The user can allow it in Clara under Profile → AI connectors.")
            if ctx.get("token") is not None:
                await _log_activity(user, ctx["token"], ctx.get("client") or ctx["token"].get("client") or "AI app",
                                    params.get("name"), params.get("arguments") or {}, False, "Not allowed on this connector", 0, None)
            return {"jsonrpc": "2.0", "id": id_, "result": {"content": [{"type": "text", "text": msg}], "isError": True}}
        started = datetime.now(timezone.utc)
        args = params.get("arguments") or {}
        data, err = None, ""
        try:
            data = await tool["fn"](ctx.get("site_user") or user, {**args, "_scopes": ctx.get("scopes") or list(SCOPES)})
            result = {
                "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=1, default=str)}],
                "isError": False,
            }
        except ToolError as e:
            err = str(e)
            result = {"content": [{"type": "text", "text": str(e)}], "isError": True}
        except Exception:
            log.exception("MCP tool %s failed", params.get("name"))
            err = "Something went wrong in Clara."
            result = {"content": [{"type": "text", "text": "Something went wrong in Clara. Try again."}], "isError": True}
        if ctx.get("token") is not None:
            ms = int((datetime.now(timezone.utc) - started).total_seconds() * 1000)
            client = ctx.get("client") or ctx["token"].get("client") or client_label("", ctx.get("agent", ""))
            await _log_activity(user, ctx["token"], client, params.get("name"), args, not err, err, ms, data)
    elif method.startswith("notifications/"):
        return None
    else:
        return None if is_notification else _error(id_, -32601, f"Method not found: {method}")

    return None if is_notification else {"jsonrpc": "2.0", "id": id_, "result": result}


async def _serve(request: Request, token: str):
    found = await _token_and_user(token)
    user = found[1] if found else None
    if not user:
        return JSONResponse(
            status_code=401,
            content=_error(None, -32001, "This connector link is invalid or was removed. Create a new one in your Clara profile."),
        )
    try:
        body = await request.json()
    except Exception:
        return JSONResponse(status_code=400, content=_error(None, -32700, "Parse error"))

    ctx = {"token": found[0], "agent": request.headers.get("user-agent", ""),
           "scopes": token_scopes(found[0]), "site_user": {**user, "_mcp_sites": found[0].get("sites") or []}}
    if isinstance(body, list):
        replies = [r for r in [await _handle(user, m, ctx) for m in body] if r is not None]
        return JSONResponse(replies) if replies else Response(status_code=202)
    reply = await _handle(user, body, ctx)
    return JSONResponse(reply) if reply is not None else Response(status_code=202)


def _bearer(request: Request) -> str:
    auth = request.headers.get("authorization", "")
    return auth.split(" ", 1)[1].strip() if auth.lower().startswith("bearer ") else ""


@mcp_router.post("")
async def mcp_bearer(request: Request):
    return await _serve(request, _bearer(request))


@mcp_router.post("/c/{token}")
async def mcp_path(token: str, request: Request):
    return await _serve(request, token)


@mcp_router.get("")
@mcp_router.get("/c/{token}")
async def mcp_no_stream(token: str = ""):
    # No server-initiated messages; clients fall back to plain POST.
    return Response(status_code=405, headers={"Allow": "POST"})


@mcp_router.delete("")
@mcp_router.delete("/c/{token}")
async def mcp_end_session(token: str = ""):
    return Response(status_code=405, headers={"Allow": "POST"})
