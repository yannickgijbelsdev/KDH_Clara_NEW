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
    "New articles are always saved as drafts for a person to review."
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


@mcp_router.delete("/tokens/{token_id}")
async def delete_token(token_id: str, current_user: dict = Depends(get_current_user)):
    res = await db.mcp_tokens.delete_one({"id": token_id, "user_id": current_user["id"]})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="Connector not found")
    return {"ok": True}


async def _user_for_token(token: str) -> Optional[dict]:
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
    return user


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
    await db.content_items.insert_one(dict(doc))
    base = os.environ.get("PUBLIC_APP_URL") or os.environ.get("REACT_APP_BACKEND_URL") or ""
    return {
        "id": doc["id"],
        "status": "draft",
        "open_in_clara": f"{base.rstrip('/')}/{site.get('slug')}/content/{doc['id']}" if base else None,
        "note": "Saved as a draft. Someone still has to review and publish it in Clara.",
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
            },
            "required": ["site", "title", "body"],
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
            "annotations": {"readOnlyHint": t["readOnly"], "destructiveHint": False, "openWorldHint": False},
        })
    return out


# ── JSON-RPC ─────────────────────────────────────────────────────────

def _error(id_, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": id_, "error": {"code": code, "message": message}}


async def _handle(user: dict, msg: dict) -> Optional[dict]:
    if not isinstance(msg, dict) or msg.get("jsonrpc") != "2.0" or "method" not in msg:
        return _error(msg.get("id") if isinstance(msg, dict) else None, -32600, "Invalid request")
    method, id_, params = msg["method"], msg.get("id"), msg.get("params") or {}
    is_notification = "id" not in msg

    if method == "initialize":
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
        try:
            data = await tool["fn"](user, params.get("arguments") or {})
            result = {
                "content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False, indent=1, default=str)}],
                "isError": False,
            }
        except ToolError as e:
            result = {"content": [{"type": "text", "text": str(e)}], "isError": True}
        except Exception:
            log.exception("MCP tool %s failed", params.get("name"))
            result = {"content": [{"type": "text", "text": "Something went wrong in Clara. Try again."}], "isError": True}
    elif method.startswith("notifications/"):
        return None
    else:
        return None if is_notification else _error(id_, -32601, f"Method not found: {method}")

    return None if is_notification else {"jsonrpc": "2.0", "id": id_, "result": result}


async def _serve(request: Request, token: str):
    user = await _user_for_token(token)
    if not user:
        return JSONResponse(
            status_code=401,
            content=_error(None, -32001, "This connector link is invalid or was removed. Create a new one in your Clara profile."),
        )
    try:
        body = await request.json()
    except Exception:
        return JSONResponse(status_code=400, content=_error(None, -32700, "Parse error"))

    if isinstance(body, list):
        replies = [r for r in [await _handle(user, m) for m in body] if r is not None]
        return JSONResponse(replies) if replies else Response(status_code=202)
    reply = await _handle(user, body)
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
