"""Social channels: connect Facebook Pages, Instagram business accounts and
LinkedIn Pages once per site, then share content items to them now or later."""
import logging
import os
import re
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional
from urllib.parse import urlencode

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

from database import db
from services.auth import get_current_user, require_editor_or_admin
from services.main_site_context import validate_main_site_access
from services.security.encryption import decrypt, encrypt, mask
from services.social_publish import GRAPH, GRAPH_VERSION, LINKEDIN_API, _li_headers, publish_post

log = logging.getLogger(__name__)

social_router = APIRouter(prefix="/social", tags=["Social channels"])

META_SCOPES = ",".join([
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_posts",
    "business_management",
    "instagram_basic",
    "instagram_content_publish",
])
LINKEDIN_SCOPES = "r_organization_social w_organization_social rw_organization_admin"
PROVIDERS = ("meta", "linkedin")
LIMITS = {"facebook": 63206, "instagram": 2200, "linkedin": 3000}


# ── Models ───────────────────────────────────────────────────────────

class AppCredentials(BaseModel):
    client_id: str
    client_secret: Optional[str] = None


class SelectAccounts(BaseModel):
    pending_id: str
    remote_ids: List[str]


class AccountUpdate(BaseModel):
    enabled: Optional[bool] = None
    default_on: Optional[bool] = None


class Defaults(BaseModel):
    include_link: bool = True
    add_utm: bool = True
    hashtags: str = ""


class ChannelText(BaseModel):
    account_id: str
    text: str


class SharePost(BaseModel):
    content_id: str
    channels: List[ChannelText]
    include_link: bool = True
    link: Optional[str] = None
    image_url: Optional[str] = None
    scheduled_at: Optional[str] = None


# ── Helpers ──────────────────────────────────────────────────────────

def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


async def _app_creds(main_site_id: str, provider: str) -> dict:
    """Site-level credentials win; otherwise fall back to the server env."""
    doc = await db.social_apps.find_one({"main_site_id": main_site_id, "provider": provider}, {"_id": 0}) or {}
    if doc.get("client_id") and doc.get("client_secret"):
        return {"client_id": doc["client_id"], "client_secret": decrypt(doc["client_secret"]), "source": "site"}
    env = {"meta": ("META_APP_ID", "META_APP_SECRET"), "linkedin": ("LINKEDIN_CLIENT_ID", "LINKEDIN_CLIENT_SECRET")}
    cid, secret = (os.environ.get(k, "") for k in env[provider])
    if cid and secret:
        return {"client_id": cid, "client_secret": secret, "source": "server"}
    return {}


async def _site_admin(request: Request, current_user: dict) -> str:
    """Connecting channels is limited to site admins, whatever the content rights."""
    main_site_id = await validate_main_site_access(request, current_user)
    if current_user.get("is_network_admin") or current_user.get("is_system_admin") or current_user.get("role") == "admin":
        return main_site_id
    access = await db.main_site_users.find_one(
        {"user_id": current_user["id"], "main_site_id": main_site_id}, {"_id": 0, "role": 1})
    if (access or {}).get("role") != "admin":
        raise HTTPException(status_code=403, detail="Only site admins can manage social channels.")
    return main_site_id


def _redirect_uri(request: Request, provider: str) -> str:
    from services.public_url import public_base
    base = os.environ.get("SOCIAL_REDIRECT_BASE") or public_base(request)
    return f"{base.rstrip('/')}/api/social/auth/{provider}/callback"


def _public_account(acc: dict) -> dict:
    acc = {k: v for k, v in acc.items() if k not in ("_id", "access_token", "refresh_token")}
    return acc


def _popup(payload: str) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html><html><body style="font-family:sans-serif;background:#0b0d12;color:#e5e7eb">
<script>
  try {{ window.opener && window.opener.postMessage({payload}, '*'); }} catch (e) {{}}
  setTimeout(function () {{ window.close(); }}, 300);
</script><p style="padding:24px">You can close this window.</p></body></html>""")


def _strip_html(html: str) -> str:
    text = re.sub(r"<[^>]+>", " ", html or "")
    return re.sub(r"\s+", " ", text).strip()


def _with_utm(link: str, network: str) -> str:
    if not link or "utm_source=" in link:
        return link
    sep = "&" if "?" in link else "?"
    return f"{link}{sep}{urlencode({'utm_source': network, 'utm_medium': 'social', 'utm_campaign': 'clara'})}"


async def _content_link(content: dict) -> str:
    pub = await db.content_item_publishes.find_one(
        {"content_item_id": content["id"], "wp_permalink": {"$nin": [None, ""]}},
        {"_id": 0, "wp_permalink": 1}, sort=[("updated_at", -1)],
    )
    if pub:
        return pub["wp_permalink"]
    return content.get("wp_permalink") or content.get("external_url") or ""


# ── Status & configuration ───────────────────────────────────────────

@social_router.get("/status")
async def status(request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await validate_main_site_access(request, current_user)
    apps = {}
    for provider in PROVIDERS:
        creds = await _app_creds(main_site_id, provider)
        apps[provider] = {
            "configured": bool(creds),
            "source": creds.get("source"),
            "client_id": mask(creds.get("client_id", ""), 4) if creds else "",
            "redirect_uri": _redirect_uri(request, provider),
        }
    accounts = await db.social_accounts.find({"main_site_id": main_site_id}, {"_id": 0}).sort("created_at", 1).to_list(50)
    defaults = await db.social_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) or {}
    return {
        "apps": apps,
        "accounts": [_public_account(a) for a in accounts],
        "defaults": {
            "include_link": defaults.get("include_link", True),
            "add_utm": defaults.get("add_utm", True),
            "hashtags": defaults.get("hashtags", ""),
        },
        "limits": LIMITS,
    }


@social_router.put("/apps/{provider}")
async def save_app(provider: str, data: AppCredentials, request: Request, current_user: dict = Depends(get_current_user)):
    if provider not in PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    main_site_id = await _site_admin(request, current_user)
    update = {"client_id": data.client_id.strip(), "updated_at": _now(), "updated_by": current_user.get("email")}
    if data.client_secret:
        update["client_secret"] = encrypt(data.client_secret.strip())
    await db.social_apps.update_one(
        {"main_site_id": main_site_id, "provider": provider},
        {"$set": update, "$setOnInsert": {"main_site_id": main_site_id, "provider": provider}},
        upsert=True,
    )
    return {"ok": True}


@social_router.put("/defaults")
async def save_defaults(data: Defaults, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    main_site_id = await validate_main_site_access(request, current_user)
    await db.social_settings.update_one(
        {"main_site_id": main_site_id},
        {"$set": {**data.dict(), "main_site_id": main_site_id, "updated_at": _now()}},
        upsert=True,
    )
    return {"ok": True}


# ── OAuth ────────────────────────────────────────────────────────────

@social_router.get("/auth/{provider}/url")
async def auth_url(provider: str, request: Request, current_user: dict = Depends(get_current_user)):
    if provider not in PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown provider")
    main_site_id = await _site_admin(request, current_user)
    creds = await _app_creds(main_site_id, provider)
    if not creds:
        name = "Meta" if provider == "meta" else "LinkedIn"
        raise HTTPException(status_code=400, detail=f"Add the {name} app ID and secret first.")

    state = uuid.uuid4().hex
    await db.social_oauth_states.insert_one({
        "state": state, "provider": provider, "main_site_id": main_site_id,
        "user_id": current_user["id"], "created_at": _now(),
    })
    redirect = _redirect_uri(request, provider)
    if provider == "meta":
        url = f"https://www.facebook.com/{GRAPH_VERSION}/dialog/oauth?" + urlencode({
            "client_id": creds["client_id"], "redirect_uri": redirect, "state": state,
            "scope": META_SCOPES, "response_type": "code",
        })
    else:
        url = "https://www.linkedin.com/oauth/v2/authorization?" + urlencode({
            "response_type": "code", "client_id": creds["client_id"], "redirect_uri": redirect,
            "state": state, "scope": LINKEDIN_SCOPES,
        })
    return {"url": url}


async def _meta_candidates(client: httpx.AsyncClient, creds: dict, code: str, redirect: str) -> list:
    resp = await client.get(f"{GRAPH}/oauth/access_token", params={
        "client_id": creds["client_id"], "client_secret": creds["client_secret"],
        "redirect_uri": redirect, "code": code,
    })
    resp.raise_for_status()
    short_token = resp.json()["access_token"]
    # Page tokens derived from a long-lived user token don't expire.
    resp = await client.get(f"{GRAPH}/oauth/access_token", params={
        "grant_type": "fb_exchange_token", "client_id": creds["client_id"],
        "client_secret": creds["client_secret"], "fb_exchange_token": short_token,
    })
    resp.raise_for_status()
    user_token = resp.json()["access_token"]

    resp = await client.get(f"{GRAPH}/me/accounts", params={
        "access_token": user_token, "limit": 100,
        "fields": "id,name,access_token,picture{url},instagram_business_account{id,username,name,profile_picture_url}",
    })
    resp.raise_for_status()
    out = []
    for page in resp.json().get("data", []):
        out.append({
            "network": "facebook", "remote_id": page["id"], "name": page.get("name"),
            "handle": None, "avatar_url": ((page.get("picture") or {}).get("data") or {}).get("url"),
            "access_token": encrypt(page["access_token"]), "token_expires_at": None,
        })
        ig = page.get("instagram_business_account")
        if ig:
            out.append({
                "network": "instagram", "remote_id": ig["id"], "name": ig.get("name") or ig.get("username"),
                "handle": ig.get("username"), "avatar_url": ig.get("profile_picture_url"),
                "access_token": encrypt(page["access_token"]), "token_expires_at": None,
                "linked_page": page.get("name"),
            })
    return out


async def _linkedin_candidates(client: httpx.AsyncClient, creds: dict, code: str, redirect: str) -> list:
    resp = await client.post("https://www.linkedin.com/oauth/v2/accessToken", data={
        "grant_type": "authorization_code", "code": code, "redirect_uri": redirect,
        "client_id": creds["client_id"], "client_secret": creds["client_secret"],
    })
    resp.raise_for_status()
    tok = resp.json()
    token = tok["access_token"]
    expires = (datetime.now(timezone.utc) + timedelta(seconds=int(tok.get("expires_in", 0)))).isoformat()

    resp = await client.get(f"{LINKEDIN_API}/organizationAcls", headers=_li_headers(token), params={
        "q": "roleAssignee", "role": "ADMINISTRATOR", "state": "APPROVED",
    })
    resp.raise_for_status()
    out = []
    for el in resp.json().get("elements", []):
        urn = el.get("organization") or ""
        org_id = urn.rsplit(":", 1)[-1]
        if not org_id:
            continue
        name, vanity = org_id, None
        org = await client.get(f"{LINKEDIN_API}/organizations/{org_id}", headers=_li_headers(token))
        if org.status_code < 400:
            body = org.json()
            name = body.get("localizedName") or name
            vanity = body.get("vanityName")
        out.append({
            "network": "linkedin", "remote_id": org_id, "name": name, "handle": vanity,
            "avatar_url": None, "access_token": encrypt(token),
            "refresh_token": encrypt(tok["refresh_token"]) if tok.get("refresh_token") else None,
            "token_expires_at": expires,
        })
    return out


@social_router.get("/auth/{provider}/callback")
async def auth_callback(
    provider: str,
    request: Request,
    code: Optional[str] = Query(None),
    state: Optional[str] = Query(None),
    error: Optional[str] = Query(None),
    error_description: Optional[str] = Query(None),
):
    state_doc = await db.social_oauth_states.find_one({"state": state, "provider": provider}) if state else None
    if not state_doc:
        return _popup("{type:'clara-social-auth', ok:false, error:'This sign-in link expired. Try again.'}")
    await db.social_oauth_states.delete_one({"state": state})
    if error or not code:
        msg = (error_description or error or "Cancelled").replace("'", " ")
        return _popup(f"{{type:'clara-social-auth', ok:false, error:'{msg}'}}")

    creds = await _app_creds(state_doc["main_site_id"], provider)
    redirect = _redirect_uri(request, provider)
    try:
        async with httpx.AsyncClient(timeout=30) as client:
            if provider == "meta":
                candidates = await _meta_candidates(client, creds, code, redirect)
            else:
                candidates = await _linkedin_candidates(client, creds, code, redirect)
    except httpx.HTTPStatusError as e:
        log.warning("Social OAuth (%s) failed: %s", provider, e.response.text[:300])
        return _popup("{type:'clara-social-auth', ok:false, error:'The network refused the connection. Check the app permissions.'}")
    except Exception as e:
        log.exception("Social OAuth (%s) error: %s", provider, e)
        return _popup("{type:'clara-social-auth', ok:false, error:'Something went wrong while connecting.'}")

    pending_id = uuid.uuid4().hex
    await db.social_oauth_pending.insert_one({
        "id": pending_id, "provider": provider, "main_site_id": state_doc["main_site_id"],
        "user_id": state_doc["user_id"], "candidates": candidates, "created_at": _now(),
    })
    return _popup(f"{{type:'clara-social-auth', ok:true, provider:'{provider}', pending_id:'{pending_id}'}}")


@social_router.get("/pending/{pending_id}")
async def pending(pending_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await _site_admin(request, current_user)
    doc = await db.social_oauth_pending.find_one({"id": pending_id, "main_site_id": main_site_id}, {"_id": 0})
    if not doc:
        raise HTTPException(status_code=404, detail="This connection request expired. Connect again.")
    existing = {
        (a["network"], a["remote_id"])
        async for a in db.social_accounts.find({"main_site_id": main_site_id}, {"network": 1, "remote_id": 1})
    }
    return {
        "provider": doc["provider"],
        "candidates": [
            {k: c.get(k) for k in ("network", "remote_id", "name", "handle", "avatar_url", "linked_page")}
            | {"connected": (c["network"], c["remote_id"]) in existing}
            for c in doc["candidates"]
        ],
    }


@social_router.post("/accounts")
async def add_accounts(data: SelectAccounts, request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await _site_admin(request, current_user)
    doc = await db.social_oauth_pending.find_one({"id": data.pending_id, "main_site_id": main_site_id})
    if not doc:
        raise HTTPException(status_code=404, detail="This connection request expired. Connect again.")
    wanted = set(data.remote_ids)
    now = _now()
    saved = []
    for c in doc["candidates"]:
        if c["remote_id"] not in wanted:
            continue
        fields = {
            **c, "main_site_id": main_site_id, "status": "connected",
            "connected_by": current_user.get("email"), "updated_at": now,
        }
        existing = await db.social_accounts.find_one(
            {"main_site_id": main_site_id, "network": c["network"], "remote_id": c["remote_id"]}, {"id": 1})
        if existing:
            await db.social_accounts.update_one({"id": existing["id"]}, {"$set": fields})
        else:
            fields.update({"id": str(uuid.uuid4()), "enabled": True, "default_on": True, "created_at": now})
            await db.social_accounts.insert_one(fields)
        saved.append(c["remote_id"])
    await db.social_oauth_pending.delete_one({"id": data.pending_id})
    return {"ok": True, "saved": len(saved)}


@social_router.patch("/accounts/{account_id}")
async def update_account(account_id: str, data: AccountUpdate, request: Request,
                         current_user: dict = Depends(get_current_user)):
    main_site_id = await _site_admin(request, current_user)
    update = {k: v for k, v in data.dict().items() if v is not None}
    if not update:
        return {"ok": True}
    update["updated_at"] = _now()
    res = await db.social_accounts.update_one({"id": account_id, "main_site_id": main_site_id}, {"$set": update})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Channel not found")
    return {"ok": True}


@social_router.delete("/accounts/{account_id}")
async def remove_account(account_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await _site_admin(request, current_user)
    res = await db.social_accounts.delete_one({"id": account_id, "main_site_id": main_site_id})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="Channel not found")
    await db.social_posts.update_many(
        {"account_id": account_id, "status": "scheduled"},
        {"$set": {"status": "cancelled", "error": "Channel removed", "updated_at": _now()}},
    )
    return {"ok": True}


# ── Sharing ──────────────────────────────────────────────────────────

@social_router.get("/content/{content_id}/draft")
async def share_draft(content_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    """Everything the share dialog needs to prefill text and render previews."""
    from routers.content import _get_featured_image_url

    main_site_id = await validate_main_site_access(request, current_user)
    content = await db.content_items.find_one({"id": content_id, "main_site_id": main_site_id}, {"_id": 0})
    if not content:
        raise HTTPException(status_code=404, detail="Content not found")
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1, "logo_url": 1, "domain": 1}) or {}
    settings = await db.social_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) or {}
    excerpt = _strip_html(content.get("excerpt") or "") or _strip_html(content.get("body") or "")[:280]
    accounts = await db.social_accounts.find(
        {"main_site_id": main_site_id, "enabled": True}, {"_id": 0, "access_token": 0, "refresh_token": 0},
    ).to_list(50)
    history = await db.social_posts.find({"content_id": content_id}, {"_id": 0}).sort("created_at", -1).to_list(50)
    return {
        "title": content.get("title") or "",
        "excerpt": excerpt,
        "status": content.get("status"),
        "image_url": _get_featured_image_url(content),
        "link": await _content_link(content),
        "site_name": site.get("name") or "",
        "site_logo": site.get("logo_url") or "",
        "domain": site.get("domain") or "",
        "defaults": {
            "include_link": settings.get("include_link", True),
            "add_utm": settings.get("add_utm", True),
            "hashtags": settings.get("hashtags", ""),
        },
        "accounts": accounts,
        "history": history,
        "limits": LIMITS,
    }


@social_router.post("/posts")
async def create_posts(data: SharePost, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    main_site_id = await validate_main_site_access(request, current_user)
    content = await db.content_items.find_one({"id": data.content_id, "main_site_id": main_site_id}, {"_id": 0})
    if not content:
        raise HTTPException(status_code=404, detail="Content not found")
    if not data.channels:
        raise HTTPException(status_code=400, detail="Pick at least one channel.")

    scheduled = None
    if data.scheduled_at:
        try:
            scheduled = datetime.fromisoformat(data.scheduled_at.replace("Z", "+00:00"))
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid date")
        if scheduled.tzinfo is None:
            scheduled = scheduled.replace(tzinfo=timezone.utc)
        if scheduled <= datetime.now(timezone.utc) + timedelta(minutes=1):
            scheduled = None

    settings = await db.social_settings.find_one({"main_site_id": main_site_id}, {"_id": 0}) or {}
    link = (data.link or await _content_link(content)).strip()
    if data.include_link and not link:
        raise HTTPException(status_code=400, detail="This item has no public link yet. Publish it first or turn off the link.")

    from routers.content import _get_featured_image_url
    image = data.image_url if data.image_url is not None else _get_featured_image_url(content)
    excerpt = _strip_html(content.get("excerpt") or "")[:250]

    errors, rows = [], []
    for ch in data.channels:
        account = await db.social_accounts.find_one({"id": ch.account_id, "main_site_id": main_site_id}, {"_id": 0})
        if not account:
            errors.append(f"Channel {ch.account_id} not found")
            continue
        text = ch.text.strip()
        if not text:
            errors.append(f"{account['name']}: text is empty")
            continue
        if len(text) > LIMITS.get(account["network"], 3000):
            errors.append(f"{account['name']}: text is too long")
            continue
        if account["network"] == "instagram" and not image:
            errors.append(f"{account['name']}: Instagram needs an image")
            continue
        row_link = _with_utm(link, account["network"]) if settings.get("add_utm", True) else link
        rows.append({
            "id": str(uuid.uuid4()),
            "main_site_id": main_site_id,
            "content_id": data.content_id,
            "account_id": account["id"],
            "network": account["network"],
            "account_name": account["name"],
            "text": text,
            "include_link": data.include_link and account["network"] != "instagram",
            "link": row_link,
            "image_url": image or None,
            "title": content.get("title") or "",
            "description": excerpt,
            "status": "scheduled" if scheduled else "queued",
            "scheduled_at": scheduled.isoformat() if scheduled else None,
            "created_by": current_user.get("email"),
            "created_at": _now(),
            "updated_at": _now(),
        })
    if errors:
        raise HTTPException(status_code=400, detail="; ".join(errors))

    await db.social_posts.insert_many([dict(r) for r in rows])
    results = []
    for row in rows:
        if scheduled:
            results.append({"id": row["id"], "status": "scheduled"})
        else:
            outcome = await publish_post(row)
            results.append({"id": row["id"], "status": "published" if outcome["ok"] else "failed",
                            "error": outcome.get("error"), "permalink": outcome.get("permalink")})
    return {"results": results}


@social_router.get("/posts")
async def list_posts(request: Request, content_id: Optional[str] = None, limit: int = 50,
                     current_user: dict = Depends(get_current_user)):
    main_site_id = await validate_main_site_access(request, current_user)
    query = {"main_site_id": main_site_id}
    if content_id:
        query["content_id"] = content_id
    posts = await db.social_posts.find(query, {"_id": 0}).sort("created_at", -1).to_list(min(limit, 200))
    return {"posts": posts}


@social_router.delete("/posts/{post_id}")
async def cancel_post(post_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    main_site_id = await validate_main_site_access(request, current_user)
    res = await db.social_posts.update_one(
        {"id": post_id, "main_site_id": main_site_id, "status": "scheduled"},
        {"$set": {"status": "cancelled", "updated_at": _now()}},
    )
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Only scheduled posts can be cancelled.")
    return {"ok": True}


@social_router.post("/posts/{post_id}/retry")
async def retry_post(post_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    main_site_id = await validate_main_site_access(request, current_user)
    post = await db.social_posts.find_one({"id": post_id, "main_site_id": main_site_id, "status": "failed"}, {"_id": 0})
    if not post:
        raise HTTPException(status_code=404, detail="Only failed posts can be retried.")
    outcome = await publish_post(post)
    return {"status": "published" if outcome["ok"] else "failed", "error": outcome.get("error")}
