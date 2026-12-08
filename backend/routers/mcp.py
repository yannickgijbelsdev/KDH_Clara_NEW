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

SERVER_INFO = {"name": "clara", "title": "Clara", "version": "1.0.0"}
PROTOCOL_VERSIONS = ("2025-06-18", "2025-03-26", "2024-11-05")
LOCAL_TZ = ZoneInfo("Europe/Brussels")
EDIT_ROLES = {"admin", "news_admin", "editor"}
MAX_TOKENS_PER_USER = 10

INSTRUCTIONS = (
    "Clara manages radio stations and their websites: shows and schedules, "
    "articles in the content library, and the sites a user has access to. "
    "Call list_sites first; other tools take a site slug from that list. "
    "create_draft saves a new article as a draft. publish_article puts an article "
    "live on the site; only site admins and news admins may do that, and the "
    "article needs a featured image with a photo credit (give image_url and "
    "image_credit to create_draft). Only publish when the user asks for it."
)


# ── Tokens ───────────────────────────────────────────────────────────

def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def _public_base(request: Request) -> str:
    base = os.environ.get("PUBLIC_API_BASE") or os.environ.get("REACT_APP_BACKEND_URL") or str(request.base_url)
    return base.rstrip("/")


class TokenCreate(BaseModel):
    name: Optional[str] = None
    days: Optional[int] = None  # how long the connector works; see TOKEN_DAYS


# A connector works for a limited time; afterwards the user makes a new one.
TOKEN_DAYS = (30, 90, 365)
DEFAULT_TOKEN_DAYS = 90


@mcp_router.get("/tokens")
async def list_tokens(request: Request, current_user: dict = Depends(get_current_user)):
    tokens = await db.mcp_tokens.find(
        {"user_id": current_user["id"]}, {"_id": 0, "token_hash": 0}
    ).sort("created_at", -1).to_list(MAX_TOKENS_PER_USER)
    return {"tokens": tokens, "endpoint": f"{_public_base(request)}/api/mcp"}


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
    await db.mcp_tokens.update_one(
        {"id": doc["id"]}, {"$set": {"last_used_at": datetime.now(timezone.utc).isoformat()}}
    )
    return doc, user


# ── Access helpers ───────────────────────────────────────────────────

async def _sites_for(user: dict) -> list:
    fields = {"_id": 0, "id": 1, "name": 1, "slug": 1, "site_type": 1, "enabled_features": 1}
    if user.get("is_network_admin") or user.get("is_system_admin"):
        sites = await db.main_sites.find({}, fields).to_list(500)
        return [{**s, "role": "admin"} for s in sites]
    access = await db.main_site_users.find({"user_id": user["id"]}, {"_id": 0}).to_list(500)
    roles = {a["main_site_id"]: a.get("role", "viewer") for a in access}
    if not roles:
        return []
    sites = await db.main_sites.find({"id": {"$in": list(roles)}}, fields).to_list(500)
    return [{**s, "role": roles.get(s["id"], "viewer")} for s in sites]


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
    if re.search(r"<\s*(p|h\d|ul|ol|div)\b", text or "", re.I):
        return text
    parts = [p.strip() for p in re.split(r"\n\s*\n", text or "") if p.strip()]
    esc = lambda s: s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\n", "<br>")
    return "".join(f"<p>{esc(p)}</p>" for p in parts)


class ToolError(Exception):
    pass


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
        "link": item.get("wp_permalink") or item.get("external_url") or None,
        "created_at": item.get("created_at"),
        "updated_at": item.get("updated_at"),
    }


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
    doc = {
        "id": str(uuid.uuid4()),
        "title": title[:300],
        "type": "text",
        "body": _paragraphs(args.get("body") or ""),
        "excerpt": (args.get("excerpt") or "").strip()[:600],
        "external_url": "",
        "category_id": None,
        "status": "draft",
        "team_id": user.get("team_id", ""),
        "main_site_id": site["id"],
        "created_by": user["id"],
        "created_via": "mcp",
        "created_at": now,
        "updated_at": now,
    }
    if image_url:
        doc["featured_image"] = {"url": image_url, "photo_credit": (args.get("image_credit") or "").strip()[:200]}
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


SITE_ARG = {"type": "string", "description": "Site slug from list_sites, e.g. 'grk'"}

TOOLS = {
    "list_sites": {
        "fn": tool_list_sites,
        "description": "List the Clara sites you have access to, with your role on each.",
        "inputSchema": {"type": "object", "properties": {}},
        "readOnly": True,
    },
    "get_schedule": {
        "fn": tool_get_schedule,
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
        "description": "Read one article from the content library, including its full text.",
        "inputSchema": {
            "type": "object",
            "properties": {"site": SITE_ARG, "id": {"type": "string", "description": "Article id from search_content"}},
            "required": ["site", "id"],
        },
        "readOnly": True,
    },
    "create_draft": {
        "fn": tool_create_draft,
        "description": "Save a new article as a draft in a site's content library. It is not published.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "site": SITE_ARG,
                "title": {"type": "string"},
                "body": {"type": "string", "description": "Article text. Plain text with blank lines between paragraphs, or HTML."},
                "excerpt": {"type": "string", "description": "Short intro shown in lists and previews"},
                "image_url": {"type": "string", "description": "Optional https link to the featured photo (needed to publish)"},
                "image_credit": {"type": "string", "description": "Photo credit / source for that photo (needed to publish)"},
            },
            "required": ["site", "title", "body"],
        },
        "readOnly": False,
    },
    "publish_article": {
        "fn": tool_publish_article,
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


def _tool_list() -> list:
    out = []
    for name, t in TOOLS.items():
        out.append({
            "name": name,
            "description": t["description"],
            "inputSchema": t["inputSchema"],
            "annotations": {"readOnlyHint": t["readOnly"], "destructiveHint": False,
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
        result = {"tools": _tool_list()}
    elif method == "tools/call":
        tool = TOOLS.get(params.get("name"))
        if not tool:
            return _error(id_, -32602, f"Unknown tool: {params.get('name')}")
        started = datetime.now(timezone.utc)
        args = params.get("arguments") or {}
        data, err = None, ""
        try:
            data = await tool["fn"](user, args)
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

    ctx = {"token": found[0], "agent": request.headers.get("user-agent", "")}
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
