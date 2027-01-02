"""Clara Webview: a customer changes texts, photos and links of their own website.

The website marks what may change with `data-clara="some.key"` and loads one
script from Clara. That script carries the published values and puts them in
the page. Somebody who opens the website from Clara gets a one-time code in the
address (after the #, so it never reaches a server log); the script trades it
for an edit token and loads the editor. Edits are drafts until published.

What comes in from the editor ends up in the page of every visitor, so it is
cleaned here, by type, before it is stored.
"""
import hashlib
import io
import json
import re
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.parse import urlparse

import nh3
from fastapi import HTTPException

from database import db
from services.permissions import has_permission, permissions_on_site
from services.site_scope import can_open_site

STATIC = Path(__file__).resolve().parents[1] / "static" / "webview"

TYPES = ("text", "rich", "image", "background", "link", "block")
KEY = re.compile(r"^[\w.:\-]{1,120}$")
MAX_FIELDS = 2000
MAX_VERSIONS = 50
CODE_MINUTES = 2
TOKEN_HOURS = 8

_RICH_TAGS = {"a", "b", "strong", "i", "em", "u", "s", "br", "p", "ul", "ol", "li", "span", "small", "sub", "sup",
              "h2", "h3", "h4", "blockquote"}
_RICH_ATTRIBUTES = {"*": {"class"}, "a": {"href", "target"}}


def now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _later(**delta) -> str:
    return (datetime.now(timezone.utc) + timedelta(**delta)).isoformat()


def _hash(secret: str) -> str:
    return hashlib.sha256(secret.encode()).hexdigest()


# ── Addresses ────────────────────────────────────────────────────────────

def website_address(raw: str):
    """(address, origin) of a website as somebody types it."""
    raw = (raw or "").strip()
    if raw and "://" not in raw:
        raw = f"https://{raw}"
    try:
        url = urlparse(raw)
        port = url.port
    except ValueError:
        raise HTTPException(status_code=400, detail="This is not a valid website address") from None
    host = (url.hostname or "").lower()
    local = host in ("localhost", "127.0.0.1")
    if url.username or url.password or not host or ("." not in host and not local) or not re.fullmatch(r"[a-z0-9.\-]+", host):
        raise HTTPException(status_code=400, detail="This is not a valid website address")
    if url.scheme != "https" and not (local and url.scheme == "http"):
        raise HTTPException(status_code=400, detail="The website has to use https")
    origin = f"{url.scheme}://{host}" + (f":{port}" if port and port != 443 else "")
    return origin + (url.path or "/"), origin


def same_website(origin: str, site: dict) -> bool:
    """The website itself, with or without www."""
    def bare(value):
        return (value or "").lower().replace("://www.", "://", 1)
    return bool(origin) and bare(origin) == bare(site["origin"])


# ── Values ───────────────────────────────────────────────────────────────

def _text(value, limit: int) -> str:
    if value is None:
        return ""
    if not isinstance(value, str):
        raise HTTPException(status_code=400, detail="Invalid value")
    if len(value) > limit:
        raise HTTPException(status_code=400, detail=f"This text is too long (at most {limit} characters)")
    return value.replace("\x00", "")


def _address(value, schemes) -> str:
    """A link or picture address: absolute with a known scheme, or inside the website."""
    value = re.sub(r"[\x00-\x20]+", "", _text(value, 2000))
    scheme = re.match(r"^([a-zA-Z][a-zA-Z0-9+.\-]*):", value)
    if scheme and scheme[1].lower() not in schemes:
        raise HTTPException(status_code=400, detail="This kind of address is not allowed")
    return value


def clean_value(kind: str, value: dict) -> dict:
    """Only what belongs to this type of field, safe to put in a public page."""
    if kind not in TYPES or not isinstance(value, dict):
        raise HTTPException(status_code=400, detail="Invalid value")
    out = {}
    if kind == "text" and "text" in value:
        out["text"] = _text(value["text"], 10000)
    elif kind == "rich" and "html" in value:
        out["html"] = nh3.clean(_text(value["html"], 100000), tags=_RICH_TAGS, attributes=_RICH_ATTRIBUTES,
                                link_rel="noopener noreferrer", url_schemes={"http", "https", "mailto", "tel"})
    elif kind in ("image", "background"):
        if "src" in value:
            out["src"] = _address(value["src"], ("http", "https"))
            if not out["src"]:
                raise HTTPException(status_code=400, detail="Choose a picture")
        if kind == "image" and "alt" in value:
            out["alt"] = _text(value["alt"], 500)
    elif kind == "link":
        if "href" in value:
            out["href"] = _address(value["href"], ("http", "https", "mailto", "tel"))
        if "text" in value:
            out["text"] = _text(value["text"], 1000)
    if value.get("hidden"):
        out["hidden"] = True
    return out


def prepare_picture(body: bytes) -> tuple:
    """(bytes, content type, extension) of an uploaded photo, turned upright, at
    most 2400 pixels and without the place where it was taken."""
    from PIL import Image, ImageOps, UnidentifiedImageError
    try:
        with Image.open(io.BytesIO(body)) as picture:
            kind = picture.format
            if kind not in ("JPEG", "PNG", "WEBP", "GIF", "MPO"):
                raise HTTPException(status_code=400, detail="Use a JPG, PNG, WebP or GIF picture")
            if picture.width * picture.height > 80_000_000:
                raise HTTPException(status_code=400, detail="This picture is too large")
            if kind == "GIF":
                picture.verify()
                return body, "image/gif", "gif"
            picture = ImageOps.exif_transpose(picture)
            picture.thumbnail((2400, 2400))
            out = io.BytesIO()
            if kind in ("JPEG", "MPO"):
                picture.convert("RGB").save(out, "JPEG", quality=86, optimize=True, progressive=True)
                return out.getvalue(), "image/jpeg", "jpg"
            if kind == "PNG":
                picture.save(out, "PNG", optimize=True)
                return out.getvalue(), "image/png", "png"
            picture.save(out, "WEBP", quality=86)
            return out.getvalue(), "image/webp", "webp"
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, Image.DecompressionBombError):
        raise HTTPException(status_code=400, detail="This file is not a picture Clara can read") from None


# ── Who may edit ─────────────────────────────────────────────────────────

async def start_session(site: dict, user: dict, session_id: str) -> str:
    """A one-time code that opens the editor on the website."""
    await db.webview_sessions.delete_many({"expires_at": {"$lt": now()}})
    code = secrets.token_urlsafe(24)
    await db.webview_sessions.insert_one({
        "code_hash": _hash(code), "token_hash": None, "site_id": site["id"], "user_id": user["id"],
        "session_id": session_id, "expires_at": _later(minutes=CODE_MINUTES),
    })
    return code


async def trade_code(code: str) -> str:
    token = secrets.token_urlsafe(32)
    done = await db.webview_sessions.find_one_and_update(
        {"code_hash": _hash(str(code)), "expires_at": {"$gt": now()}},
        {"$set": {"code_hash": None, "token_hash": _hash(token), "expires_at": _later(hours=TOKEN_HOURS)}})
    if not done:
        raise HTTPException(status_code=401, detail="This link was used already or is too old. Open the website again from Clara.")
    return token


async def editor(token: str, origin: str):
    """(site, user) behind an edit token. The rights are looked up again on every
    call, so signing out of Clara or losing access also ends the editing."""
    ended = HTTPException(status_code=401, detail="Editing has ended. Open the website again from Clara.")
    if not token or not isinstance(token, str):
        raise ended
    row = await db.webview_sessions.find_one({"token_hash": _hash(token), "expires_at": {"$gt": now()}}, {"_id": 0})
    if not row:
        raise ended
    site = await db.webview_sites.find_one({"id": row["site_id"]}, {"_id": 0})
    user = await db.users.find_one({"id": row["user_id"]}, {"_id": 0, "password": 0, "password_hash": 0, "totp_secret": 0})
    session = await db.sessions.find_one({"id": row["session_id"]}, {"_id": 0, "active": 1})
    if not site or not user or user.get("is_blocked") or not session or not session.get("active", True):
        raise ended
    if not same_website(origin, site):
        raise HTTPException(status_code=403, detail="This is not the website that was opened from Clara")
    if not await can_open_site(user, site["main_site_id"]) or not has_permission(
            await permissions_on_site(user, site["main_site_id"]), "webview", "edit"):
        raise HTTPException(status_code=403, detail="You may not change this website")
    return site, user


# ── Drafts and versions ──────────────────────────────────────────────────

async def drafts(site_id: str) -> list:
    return await db.webview_fields.find(
        {"site_id": site_id, "draft": {"$exists": True}}, {"_id": 0, "site_id": 0}).sort("label", 1).to_list(MAX_FIELDS)


def _check_key(key) -> str:
    if not isinstance(key, str) or not KEY.match(key):
        raise HTTPException(status_code=400, detail="Invalid field name")
    return key


async def remember_fields(site_id: str, fields: list):
    """What the website says can change: names and original texts, for the list in Clara."""
    if not isinstance(fields, list):
        raise HTTPException(status_code=400, detail="Invalid fields")
    known = await db.webview_fields.count_documents({"site_id": site_id})
    for field in fields[:500]:
        if not isinstance(field, dict) or field.get("type") not in TYPES or not KEY.match(str(field.get("key"))):
            continue
        if known >= MAX_FIELDS:
            break
        await db.webview_fields.update_one(
            {"site_id": site_id, "key": field["key"]},
            {"$set": {"type": field["type"], "label": str(field.get("label") or field["key"])[:120],
                      "page": str(field.get("page") or "/")[:300], "original": str(field.get("original") or "")[:2000]}},
            upsert=True)
    await db.webview_sites.update_one({"id": site_id}, {"$set": {"seen_at": now()}})


async def save_draft(site: dict, user: dict, key: str, kind: str, value):
    """`value` None puts the original of the website back."""
    _check_key(key)
    clean = None if value is None else (clean_value(kind, value) or None)
    live = {v["key"]: v for v in site.get("live") or []}.get(key)
    where = {"site_id": site["id"], "key": key}
    if kind not in TYPES:
        raise HTTPException(status_code=400, detail="Invalid value")
    if clean == (live or {}).get("value") and (live is None or live["type"] == kind):
        await db.webview_fields.update_one(where, {"$unset": {"draft": "", "draft_at": "", "draft_by": ""}})
        return clean
    if not await db.webview_fields.find_one(where, {"_id": 1}) and \
            await db.webview_fields.count_documents({"site_id": site["id"]}) >= MAX_FIELDS:
        raise HTTPException(status_code=400, detail="This website has too many fields")
    await db.webview_fields.update_one(where, {
        "$set": {"draft": clean, "type": kind, "draft_at": now(), "draft_by": user.get("name")},
        "$setOnInsert": {"label": key, "page": "/", "original": ""}}, upsert=True)
    return clean


async def publish(site: dict, user: dict) -> dict:
    waiting = await drafts(site["id"])
    if not waiting:
        raise HTTPException(status_code=400, detail="There are no changes to publish")
    values = {v["key"]: v for v in site.get("live") or []}
    for field in waiting:
        if field["draft"] is None:
            values.pop(field["key"], None)
        else:
            values[field["key"]] = {"key": field["key"], "type": field["type"], "value": field["draft"]}
    version = await _go_live(site, user, list(values.values()), [f.get("label") or f["key"] for f in waiting])
    for field in waiting:  # an edit made in the meantime stays a draft
        await db.webview_fields.update_one(
            {"site_id": site["id"], "key": field["key"], "draft_at": field.get("draft_at")},
            {"$unset": {"draft": "", "draft_at": "", "draft_by": ""}})
    return version


async def restore(site: dict, user: dict, number: int) -> dict:
    """An earlier version live again. Number 0 is the website as it was built."""
    old = {"values": []} if number == 0 else await db.webview_versions.find_one({"site_id": site["id"], "number": number}, {"_id": 0})
    if old is None:
        raise HTTPException(status_code=404, detail="This version no longer exists")
    return await _go_live(site, user, old["values"], [], restored=number)


async def _go_live(site, user, values, changed, restored=None) -> dict:
    number = (site.get("version") or 0) + 1
    at = now()
    done = await db.webview_sites.update_one(
        {"id": site["id"], "version": site.get("version") or 0},
        {"$set": {"live": values, "version": number, "published_at": at, "published_by": user.get("name")}})
    if not done.matched_count:
        raise HTTPException(status_code=409, detail="Somebody else published just now. Try again.")
    version = {"site_id": site["id"], "main_site_id": site["main_site_id"], "number": number, "at": at,
               "by": user.get("name"), "changed": changed[:50], "restored": restored, "values": values}
    await db.webview_versions.insert_one(dict(version))
    await db.webview_versions.delete_many({"site_id": site["id"], "number": {"$lte": number - MAX_VERSIONS}})
    return {k: v for k, v in version.items() if k != "values"}


# ── What the website loads ───────────────────────────────────────────────

def website_script(site: dict, clara: str) -> str:
    """The script of one website: its published values, then the code that applies them."""
    data = {"clara": clara, "key": site["key"], "version": site.get("version") or 0,
            "values": {v["key"]: {"type": v["type"], **v["value"]} for v in site.get("live") or []}}
    # Valid inside a script, whatever a text contains
    text = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")
    return f"(function(CLARA){{\n{(STATIC / 'runtime.js').read_text('utf-8')}\n}})({text});\n"


def editor_script() -> str:
    return (STATIC / "editor.js").read_text("utf-8")
