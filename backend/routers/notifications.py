"""Notification configuration and management endpoints."""
from fastapi import APIRouter, HTTPException, Depends, BackgroundTasks, Request, Query
from fastapi.responses import HTMLResponse
from datetime import datetime, timezone
import uuid
from services.auth import get_current_user
from services.email_service import (
    SMTP_PROVIDERS, NOTIFICATION_CATEGORIES,
    test_smtp_config, send_email_with_config, build_notification_html,
    _get_branding_info,
    build_broadcast_html, get_site_notification_layout, DEFAULT_LAYOUT, SEVERITY_STYLES,
)
from database import db
from services.graph_mail import (
    get_mail_config, mail_ready, app_credentials, authorize_url, exchange_code, send_via_graph,
)
from services.security.encryption import encrypt
from services.notification_prefs import (
    PERSONAL, OPEN_CATEGORIES, prefs_of, users_with_prefs, wants_event, allowed_categories,
)

notifications_router = APIRouter(prefix="/notifications", tags=["notifications"])


def require_system_admin(current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_system_admin"):
        raise HTTPException(403, "System admin access required")
    return current_user


# ── SMTP PROVIDERS ──────────────────────────────────────────────
@notifications_router.get("/smtp-providers")
async def get_smtp_providers():
    """Get available SMTP provider templates."""
    return [{"id": k, **v} for k, v in SMTP_PROVIDERS.items()]


# ── NOTIFICATION CATEGORIES ─────────────────────────────────────
@notifications_router.get("/categories")
async def get_notification_categories():
    """Get all notification categories."""
    return [{"id": k, **{kk: vv for kk, vv in v.items() if kk != "events"}} for k, v in NOTIFICATION_CATEGORIES.items()]


# ── SMTP CONFIG (stored per-network, one config) ───────────────
@notifications_router.get("/smtp-config")
async def get_smtp_config(current_user: dict = Depends(require_system_admin)):
    """Get the current SMTP configuration (password masked)."""
    config = await db.notification_config.find_one({"type": "smtp"}, {"_id": 0})
    if not config:
        return {"configured": False}
    config["configured"] = True
    if config.get("password"):
        config["password"] = "••••••••"
    return config


@notifications_router.put("/smtp-config")
async def save_smtp_config(data: dict, current_user: dict = Depends(require_system_admin)):
    """Save SMTP configuration."""
    provider_id = data.get("provider", "custom")
    provider = SMTP_PROVIDERS.get(provider_id, SMTP_PROVIDERS["custom"])

    host = data.get("host") or provider.get("host", "")
    port = data.get("port") or provider.get("port", 587)

    if not host or not data.get("username"):
        raise HTTPException(400, "Host and username are required")

    doc = {
        "type": "smtp",
        "provider": provider_id,
        "host": host,
        "port": int(port),
        "use_tls": data.get("use_tls", provider.get("use_tls", True)),
        "username": data["username"],
        "from_email": data.get("from_email") or data["username"],
        "from_name": data.get("from_name", "Clara Radio Dashboard"),
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "updated_by": current_user["id"],
    }

    # Only update password if a new one is provided (not the masked version)
    if data.get("password") and data["password"] != "••••••••":
        doc["password"] = data["password"]
    else:
        existing = await db.notification_config.find_one({"type": "smtp"}, {"_id": 0, "password": 1})
        if existing and existing.get("password"):
            doc["password"] = existing["password"]

    await db.notification_config.update_one(
        {"type": "smtp"}, {"$set": doc}, upsert=True
    )
    doc.pop("_id", None)
    doc["password"] = "••••••••" if doc.get("password") else ""
    doc["configured"] = True
    return doc


@notifications_router.post("/smtp-test")
async def test_smtp(data: dict, current_user: dict = Depends(require_system_admin)):
    """Test SMTP connection with provided or stored credentials."""
    config = dict(data)

    # If password is masked, fetch the real one
    if config.get("password") == "••••••••" or not config.get("password"):
        existing = await db.notification_config.find_one({"type": "smtp"}, {"_id": 0, "password": 1})
        if existing and existing.get("password"):
            config["password"] = existing["password"]
        else:
            return {"success": False, "message": "No password provided"}

    if not config.get("host") or not config.get("username"):
        return {"success": False, "message": "Host and username are required"}

    result = await test_smtp_config(config)
    return result


@notifications_router.post("/smtp-test-email")
async def send_test_email(
    data: dict,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(require_system_admin),
):
    """Send a test email to the specified address."""
    to_email = data.get("to_email", current_user.get("email"))
    if not to_email:
        raise HTTPException(400, "Email address required")

    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        raise HTTPException(400, "SMTP not configured")

    branding = await _get_branding_info()
    html = build_notification_html(
        "Test Notification",
        "system",
        "This is a test email from Clara Global Protect. If you receive this, the SMTP configuration is working correctly!",
        user_name=current_user.get("name", ""),
        brand_name=branding["brand_name"],
        brand_logo_url=branding["brand_logo_url"],
    )

    success = await send_email_with_config(smtp_config, to_email, "Clara Global Protect — Test", html)
    if success:
        return {"message": f"Test email sent to {to_email}"}
    raise HTTPException(500, "Failed to send email. Please check the SMTP settings.")


# ── MICROSOFT 365 (GRAPH) MAIL ─────────────────────────────────
def _graph_redirect(request: Request) -> str:
    from services.public_url import public_base
    return f"{public_base(request)}/api/notifications/graph/callback"


@notifications_router.get("/graph/status")
async def graph_status(request: Request, current_user: dict = Depends(require_system_admin)):
    creds = await app_credentials()
    doc = await db.notification_config.find_one({"type": "graph_mail"}, {"_id": 0, "refresh_token": 0, "access_token": 0})
    return {
        "app_ready": bool(creds),
        "app_source": creds.get("source"),
        "app_auto": bool((await db.notification_config.find_one({"type": "graph_app", "main_site_id": {"$exists": False}}, {"_id": 0, "created_automatically": 1}) or {}).get("created_automatically")) and creds.get("source") == "saved",
        "redirect_uri": _graph_redirect(request),
        "app_needs_fix": await _app_reply_url_outdated(request, creds),
        "connected": bool(doc and doc.get("active", True) and doc.get("account")),
        "account": (doc or {}).get("account"),
        "account_name": (doc or {}).get("account_name"),
        "connected_at": (doc or {}).get("connected_at"),
        "last_error": (doc or {}).get("last_error"),
    }


async def _app_reply_url_outdated(request: Request, creds: dict) -> bool:
    """An app Clara created whose registered reply address isn't the current one
    (apps made before the https fix have none stored)."""
    if creds.get("source") not in ("saved", "site"):
        return False
    key = {"type": "graph_app", **({"main_site_id": creds["main_site_id"]} if creds.get("main_site_id") else {"main_site_id": {"$exists": False}})}
    doc = await db.notification_config.find_one(key, {"_id": 0, "created_automatically": 1, "redirect_uri": 1}) or {}
    return bool(doc.get("created_automatically")) and doc.get("redirect_uri") != _graph_redirect(request)


@notifications_router.put("/graph/app")
async def graph_save_app(data: dict, current_user: dict = Depends(require_system_admin)):
    client_id = (data.get("client_id") or "").strip()
    secret = (data.get("client_secret") or "").strip()
    if not client_id or not secret:
        raise HTTPException(400, "Client ID and secret are required")
    await db.notification_config.update_one(
        {"type": "graph_app", "main_site_id": {"$exists": False}},
        {"$set": {"type": "graph_app", "client_id": client_id, "client_secret": encrypt(secret),
                  "tenant": (data.get("tenant") or "common").strip(),
                  "updated_at": datetime.now(timezone.utc).isoformat()}},
        upsert=True,
    )
    return {"ok": True}


@notifications_router.post("/graph/auto-setup")
async def graph_auto_setup(current_user: dict = Depends(require_system_admin)):
    """Start creating the Microsoft app automatically: returns a device code to enter at Microsoft."""
    from services import graph_setup
    try:
        return await graph_setup.start(current_user["id"])
    except graph_setup.SetupError as e:
        raise HTTPException(502, str(e))


@notifications_router.post("/graph/auto-setup/{setup_id}/poll")
async def graph_auto_setup_poll(setup_id: str, request: Request, current_user: dict = Depends(require_system_admin)):
    from services import graph_setup
    from urllib.parse import urlparse
    host = urlparse(_graph_redirect(request)).hostname or "Clara"
    return await graph_setup.poll(setup_id, current_user["id"], _graph_redirect(request), f"Clara Mail ({host})")


@notifications_router.get("/graph/connect-url")
async def graph_connect_url(request: Request, current_user: dict = Depends(require_system_admin)):
    creds = await app_credentials()
    if not creds:
        raise HTTPException(400, "The Microsoft app isn't set up on this server yet.")
    state = uuid.uuid4().hex
    await db.notification_config.insert_one({
        "type": "graph_state", "state": state, "user_id": current_user["id"],
        "created_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"url": authorize_url(creds, _graph_redirect(request), state)}


def _graph_popup(ok: bool, message: str = "") -> HTMLResponse:
    import json as _json
    payload = _json.dumps({"type": "clara-graph-auth", "ok": ok, "error": message})
    return HTMLResponse(f"""<!doctype html><html><body style="font-family:sans-serif;padding:24px">
<script>try {{ window.opener && window.opener.postMessage({payload}, '*'); }} catch (e) {{}}
setTimeout(function () {{ window.close(); }}, 300);</script>
<p>{'Connected. You can close this window.' if ok else 'Could not connect: ' + message}</p></body></html>""")


@notifications_router.get("/graph/callback")
async def graph_callback(
    request: Request,
    code: str = Query(None),
    state: str = Query(None),
    error: str = Query(None),
    error_description: str = Query(None),
):
    st = await db.notification_config.find_one({"type": "graph_state", "state": state}) if state else None
    if not st:
        return _graph_popup(False, "This sign-in link expired. Try again.")
    await db.notification_config.delete_one({"_id": st["_id"]})
    if error or not code:
        return _graph_popup(False, (error_description or error or "Cancelled").split("\r")[0][:200])
    creds = await app_credentials(st.get("main_site_id") if st.get("personal") else None)
    try:
        doc = await exchange_code(creds, code, _graph_redirect(request))
    except Exception as e:
        import logging
        logging.getLogger(__name__).warning("Graph sign-in failed: %s", e)
        return _graph_popup(False, "Microsoft refused the sign-in. Check that the account has a mailbox.")
    doc["connected_by"] = st["user_id"]
    if st.get("personal"):
        doc.update(type="graph_user", user_id=st["user_id"], main_site_id=st.get("main_site_id"))
        await db.notification_config.update_one({"type": "graph_user", "user_id": st["user_id"]}, {"$set": doc}, upsert=True)
        return _graph_popup(True)
    await db.notification_config.update_one({"type": "graph_mail"}, {"$set": doc}, upsert=True)
    return _graph_popup(True)


@notifications_router.post("/graph/disconnect")
async def graph_disconnect(current_user: dict = Depends(require_system_admin)):
    await db.notification_config.delete_one({"type": "graph_mail"})
    return {"ok": True}


@notifications_router.post("/graph/test")
async def graph_test(data: dict, current_user: dict = Depends(require_system_admin)):
    config = await get_mail_config()
    if not config or config.get("provider") != "graph":
        raise HTTPException(400, "Microsoft 365 is not connected")
    to_email = (data or {}).get("to_email") or current_user.get("email")
    branding = await _get_branding_info()
    html = build_notification_html(
        "Test email", "system",
        "Clara is sending email through Microsoft 365. Nothing else to set up.",
        user_name=current_user.get("name", ""),
        brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"],
    )
    if await send_via_graph(config, to_email, f"{branding['brand_name']} — test email", html):
        return {"message": f"Test email sent to {to_email}"}
    raise HTTPException(502, "Microsoft didn't accept the message. Reconnect and try again.")


# ── MY MICROSOFT 365 (per site app, per person sign-in) ─────────
# Every organisation (site) registers its own Microsoft app once; anyone on
# the site may do that while there is none. After that each person only signs
# in with their own Microsoft account, and their Clara mail comes through it.

async def _my_site(request: Request, current_user: dict) -> dict:
    site_id = request.headers.get("X-Main-Site-ID")
    if not site_id:
        raise HTTPException(400, "Open this from one of your sites.")
    site = await db.main_sites.find_one({"id": site_id}, {"_id": 0, "id": 1, "name": 1, "slug": 1})
    if not site:
        raise HTTPException(404, "Site not found")
    return site


async def _can_manage_site_app(user: dict, site_id: str, app: dict) -> bool:
    """While there's no app anyone on the site may set it up; after that, who made
    it, the site's admins and network admins."""
    if not app:
        return True
    if user.get("is_network_admin") or user.get("is_system_admin") or app.get("created_by") == user["id"]:
        return True
    m = await db.main_site_users.find_one({"user_id": user["id"], "main_site_id": site_id}, {"_id": 0, "role": 1})
    return (m or {}).get("role") == "admin"


@notifications_router.get("/my-graph/status")
async def my_graph_status(request: Request, current_user: dict = Depends(get_current_user)):
    site = await _my_site(request, current_user)
    app = await db.notification_config.find_one({"type": "graph_app", "main_site_id": site["id"]}, {"_id": 0, "client_secret": 0}) or {}
    creds = await app_credentials(site["id"])
    mine = await db.notification_config.find_one({"type": "graph_user", "user_id": current_user["id"]},
                                                 {"_id": 0, "refresh_token": 0, "access_token": 0}) or {}
    via = None
    if mine.get("main_site_id") and mine["main_site_id"] != site["id"]:
        via = (await db.main_sites.find_one({"id": mine["main_site_id"]}, {"_id": 0, "name": 1}) or {}).get("name")
    setter = None
    if app.get("created_by"):
        setter = (await db.users.find_one({"id": app["created_by"]}, {"_id": 0, "name": 1}) or {}).get("name")
    return {
        "personal": True,
        "site": {"id": site["id"], "name": site.get("name")},
        "app_ready": bool(creds),
        "app_auto": bool(app.get("created_automatically")),
        "app_set_up_by": setter,
        "can_manage_app": await _can_manage_site_app(current_user, site["id"], app),
        "app_needs_fix": await _app_reply_url_outdated(request, creds) if creds else False,
        "redirect_uri": _graph_redirect(request),
        "connected": bool(mine.get("account") and mine.get("active", True)),
        "account": mine.get("account"),
        "account_name": mine.get("account_name"),
        "connected_at": mine.get("connected_at"),
        "connected_via_site": via,
        "last_error": mine.get("last_error"),
    }


async def _require_site_app_rights(request, current_user):
    site = await _my_site(request, current_user)
    app = await db.notification_config.find_one({"type": "graph_app", "main_site_id": site["id"]}, {"_id": 0, "created_by": 1}) or {}
    if not await _can_manage_site_app(current_user, site["id"], app):
        raise HTTPException(403, "Microsoft 365 is already set up for this site. Ask a site admin to change it.")
    return site


@notifications_router.put("/my-graph/app")
async def my_graph_save_app(data: dict, request: Request, current_user: dict = Depends(get_current_user)):
    site = await _require_site_app_rights(request, current_user)
    client_id = (data.get("client_id") or "").strip()
    secret = (data.get("client_secret") or "").strip()
    if not client_id or not secret:
        raise HTTPException(400, "Client ID and secret are required")
    await db.notification_config.update_one(
        {"type": "graph_app", "main_site_id": site["id"]},
        {"$set": {"type": "graph_app", "main_site_id": site["id"], "client_id": client_id, "client_secret": encrypt(secret),
                  "tenant": (data.get("tenant") or "common").strip(), "created_by": current_user["id"],
                  "created_automatically": False, "updated_at": datetime.now(timezone.utc).isoformat()}},
        upsert=True,
    )
    return {"ok": True}


@notifications_router.post("/my-graph/auto-setup")
async def my_graph_auto_setup(request: Request, current_user: dict = Depends(get_current_user)):
    from services import graph_setup
    site = await _require_site_app_rights(request, current_user)
    try:
        return await graph_setup.start(current_user["id"], site["id"])
    except graph_setup.SetupError as e:
        raise HTTPException(502, str(e))


@notifications_router.post("/my-graph/auto-setup/{setup_id}/poll")
async def my_graph_auto_setup_poll(setup_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    from services import graph_setup
    site = await _my_site(request, current_user)
    return await graph_setup.poll(setup_id, current_user["id"], _graph_redirect(request), f"Clara Mail ({site.get('name')})")


@notifications_router.get("/my-graph/connect-url")
async def my_graph_connect_url(request: Request, current_user: dict = Depends(get_current_user)):
    site = await _my_site(request, current_user)
    creds = await app_credentials(site["id"])
    if not creds:
        raise HTTPException(400, "Microsoft 365 isn't set up for this site yet.")
    state = uuid.uuid4().hex
    await db.notification_config.insert_one({
        "type": "graph_state", "state": state, "user_id": current_user["id"], "personal": True,
        "main_site_id": site["id"], "created_at": datetime.now(timezone.utc).isoformat(),
    })
    return {"url": authorize_url(creds, _graph_redirect(request), state)}


@notifications_router.post("/my-graph/disconnect")
async def my_graph_disconnect(current_user: dict = Depends(get_current_user)):
    await db.notification_config.delete_one({"type": "graph_user", "user_id": current_user["id"]})
    return {"ok": True}


@notifications_router.post("/my-graph/test")
async def my_graph_test(current_user: dict = Depends(get_current_user)):
    from services.graph_mail import personal_connection
    conn = await personal_connection(current_user["id"])
    if not conn:
        raise HTTPException(400, "Sign in with Microsoft first")
    branding = await _get_branding_info()
    html = build_notification_html(
        "Test email", "system",
        "Your Clara emails now come through your own Microsoft 365 mailbox.",
        user_name=current_user.get("name", ""),
        brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"],
    )
    if await send_via_graph({**conn, "provider": "graph"}, conn.get("account") or current_user.get("email"), f"{branding['brand_name']} — test email", html):
        return {"message": f"Test email sent to {conn.get('account')}"}
    raise HTTPException(502, "Microsoft didn't accept the message. Sign in again and try once more.")


# ── MY EMAIL PREFERENCES (profile) ─────────────────────────────
@notifications_router.get("/my-preferences")
async def my_email_preferences(current_user: dict = Depends(get_current_user)):
    user = await db.users.find_one({"id": current_user["id"]}, {"_id": 0}) or current_user
    allowed = await allowed_categories(user, NOTIFICATION_CATEGORIES)
    prefs = prefs_of(user)
    mail = await get_mail_config()
    from services.graph_mail import personal_connection
    return {
        "mail_ready": mail_ready(mail) and (mail.get("provider") != "personal_only" or bool(await personal_connection(current_user["id"]))),
        "customised": bool(prefs),
        "mode": (prefs or {}).get("mode", "instant"),
        "categories": [
            {"id": k, "name": v["name"], "description": v["description"],
             "enabled": bool(((prefs or {}).get("categories") or {}).get(k, False))}
            for k, v in NOTIFICATION_CATEGORIES.items() if k in allowed
        ],
        "personal": [
            {"id": k, **v, "enabled": ((prefs or {}).get("personal") or {}).get(k, True) is not False}
            for k, v in PERSONAL.items()
        ],
    }


@notifications_router.put("/my-preferences")
async def save_my_email_preferences(data: dict, current_user: dict = Depends(get_current_user)):
    mode = data.get("mode")
    if mode not in ("instant", "daily", "off"):
        raise HTTPException(400, "mode must be instant, daily or off")
    user = await db.users.find_one({"id": current_user["id"]}, {"_id": 0}) or current_user
    allowed = await allowed_categories(user, NOTIFICATION_CATEGORIES)
    cats = {k: bool(v) for k, v in (data.get("categories") or {}).items() if k in allowed}
    personal = {k: bool(v) for k, v in (data.get("personal") or {}).items() if k in PERSONAL}
    prefs = {"mode": mode, "categories": cats, "personal": personal,
             "updated_at": datetime.now(timezone.utc).isoformat()}
    await db.users.update_one({"id": current_user["id"]}, {"$set": {"preferences.email_notifications": prefs}})
    return {"ok": True, "preferences": prefs}


@notifications_router.delete("/my-preferences")
async def reset_my_email_preferences(current_user: dict = Depends(get_current_user)):
    """Go back to whatever the site's role settings say."""
    await db.users.update_one({"id": current_user["id"]}, {"$unset": {"preferences.email_notifications": ""}})
    return {"ok": True}


# ── ROLE NOTIFICATION SETTINGS ──────────────────────────────────
@notifications_router.get("/role-settings")
async def get_role_notification_settings(
    main_site_id: str = "",
    current_user: dict = Depends(require_system_admin),
):
    """Get notification settings per role for a specific main site (or global)."""
    query = {"type": "role_notifications", "main_site_id": main_site_id or "global"}
    settings = await db.notification_config.find_one(query, {"_id": 0})
    return settings.get("roles", {}) if settings else {}


@notifications_router.put("/role-settings")
async def save_role_notification_settings(data: dict, current_user: dict = Depends(require_system_admin)):
    """Save notification settings per role for a specific main site.
    
    Format: { "main_site_id": "...", "roles": { "admin": { "categories": [...], "mode": "realtime"|"daily"|"both" }, ... } }
    """
    main_site_id = data.get("main_site_id", "global") or "global"
    roles = data.get("roles", {})
    await db.notification_config.update_one(
        {"type": "role_notifications", "main_site_id": main_site_id},
        {"$set": {
            "type": "role_notifications",
            "main_site_id": main_site_id,
            "roles": roles,
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": current_user["id"],
        }},
        upsert=True,
    )
    return {"message": "Settings saved", "roles": roles}


@notifications_router.get("/site-roles/{main_site_id}")
async def get_site_roles(main_site_id: str, current_user: dict = Depends(require_system_admin)):
    """Get all roles defined for a specific main site."""
    roles = await db.roles.find(
        {"main_site_id": main_site_id},
        {"_id": 0, "slug": 1, "name": 1}
    ).to_list(100)
    # Always include default roles
    defaults = [
        {"slug": "admin", "name": "Admin"},
        {"slug": "presenter", "name": "Presenter"},
        {"slug": "editor", "name": "Editor"},
        {"slug": "viewer", "name": "Viewer"},
    ]
    seen = {r["slug"] for r in roles}
    for d in defaults:
        if d["slug"] not in seen:
            roles.insert(0, d)
    return roles


# ── SYSTEM ALERT EMAIL ──────────────────────────────────────────
@notifications_router.get("/system-alert")
async def get_system_alert_settings(current_user: dict = Depends(require_system_admin)):
    """Get the system alert email configuration."""
    doc = await db.notification_config.find_one({"type": "system_alert"}, {"_id": 0})
    return doc or {"email": "", "enabled": False, "mode": "both"}


@notifications_router.put("/system-alert")
async def save_system_alert_settings(data: dict, current_user: dict = Depends(require_system_admin)):
    """Save the system alert email — receives ALL notifications from ALL sites."""
    await db.notification_config.update_one(
        {"type": "system_alert"},
        {"$set": {
            "type": "system_alert",
            "email": data.get("email", ""),
            "enabled": data.get("enabled", False),
            "mode": data.get("mode", "both"),
            "updated_at": datetime.now(timezone.utc).isoformat(),
            "updated_by": current_user["id"],
        }},
        upsert=True,
    )
    return {"message": "System alert settings saved"}



# ── NOTIFICATION LOG (for daily summaries) ──────────────────────
@notifications_router.get("/log")
async def get_notification_log(
    limit: int = 50,
    current_user: dict = Depends(require_system_admin),
):
    """Get recent notification log entries."""
    logs = await db.notification_log.find(
        {}, {"_id": 0}
    ).sort("timestamp", -1).limit(limit).to_list(limit)
    return logs


@notifications_router.post("/send-daily-digest")
async def manual_send_daily_digest(
    current_user: dict = Depends(require_system_admin),
):
    """Manually trigger the daily digest email."""
    from services.notification_scheduler import send_daily_digest
    await send_daily_digest()
    return {"message": "Daily digest sent"}




# ── PER-SITE NOTIFICATION LAYOUT ───────────────────────────────
@notifications_router.get("/layout")
async def get_layout_settings(
    main_site_id: str = "",
    current_user: dict = Depends(get_current_user),
):
    """Get the email layout config for a site (or global)."""
    layout = await get_site_notification_layout(main_site_id or "global")
    return layout


@notifications_router.put("/layout")
async def save_layout_settings(
    data: dict,
    current_user: dict = Depends(require_system_admin),
):
    """Save layout config for a site."""
    site_scope = data.get("main_site_id") or "global"
    update = {
        "type": "layout",
        "main_site_id": site_scope,
        "show_main_site_logo": bool(data.get("show_main_site_logo", True)),
        "show_clara_logo": bool(data.get("show_clara_logo", True)),
        "banner_gradient_from": data.get("banner_gradient_from") or DEFAULT_LAYOUT["banner_gradient_from"],
        "banner_gradient_to": data.get("banner_gradient_to") or DEFAULT_LAYOUT["banner_gradient_to"],
        "footer_text": data.get("footer_text") or DEFAULT_LAYOUT["footer_text"],
        "updated_at": datetime.now(timezone.utc).isoformat(),
        "updated_by": current_user["id"],
    }
    await db.notification_config.update_one(
        {"type": "layout", "main_site_id": site_scope},
        {"$set": update},
        upsert=True,
    )
    return {"message": "Layout saved", "main_site_id": site_scope}


# ── BROADCAST PREVIEW (HTML render only) ────────────────────────
@notifications_router.post("/broadcast/preview")
async def preview_broadcast(
    data: dict,
    current_user: dict = Depends(require_system_admin),
):
    """Render an HTML preview of the broadcast email — does NOT send."""
    main_site_id = data.get("main_site_id") or ""
    layout = await get_site_notification_layout(main_site_id or "global")
    if "layout_override" in data and isinstance(data["layout_override"], dict):
        layout = {**layout, **{k: v for k, v in data["layout_override"].items() if v is not None}}
    site_name = ""
    site_logo = ""
    if main_site_id:
        site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1, "logo_url": 1})
        if site:
            site_name = site.get("name", "")
            site_logo = site.get("logo_url", "") or ""
    branding = await _get_branding_info()
    body = data.get("body") or "<p>(empty body)</p>"
    html = build_broadcast_html(
        title=data.get("title") or "Untitled announcement",
        body_html=body,
        severity=data.get("severity") or "info",
        site_name=site_name,
        sender_name=current_user.get("name") or current_user.get("email", ""),
        layout=layout,
        site_logo_url=site_logo,
        clara_logo_url=branding.get("brand_logo_url") or "",
    )
    return {"html": html, "severity": data.get("severity") or "info"}


# ── BROADCAST AUDIENCE COUNT ─────────────────────────────────────
async def _resolve_broadcast_recipients(audience: str, main_site_id: str = "", roles: list = None) -> list:
    """Resolve email recipients based on audience."""
    recipients = {}
    roles = roles or []

    if audience == "system_admins":
        async for u in db.users.find({"is_system_admin": True}, {"_id": 0, "id": 1, "email": 1, "name": 1}):
            recipients[u["email"]] = u
    elif audience == "site_admins" and main_site_id:
        accesses = await db.main_site_users.find(
            {"main_site_id": main_site_id, "role": {"$in": ["admin", "owner"]}}, {"_id": 0, "user_id": 1}
        ).to_list(500)
        ids = [a["user_id"] for a in accesses]
        async for u in db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}):
            recipients[u["email"]] = u
    elif audience == "site_editors" and main_site_id:
        accesses = await db.main_site_users.find(
            {"main_site_id": main_site_id, "role": {"$in": ["admin", "owner", "editor"]}}, {"_id": 0, "user_id": 1}
        ).to_list(500)
        ids = [a["user_id"] for a in accesses]
        async for u in db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}):
            recipients[u["email"]] = u
    elif audience == "site_all_users" and main_site_id:
        accesses = await db.main_site_users.find({"main_site_id": main_site_id}, {"_id": 0, "user_id": 1}).to_list(2000)
        ids = [a["user_id"] for a in accesses]
        async for u in db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}):
            recipients[u["email"]] = u
    elif audience == "site_specific_roles" and main_site_id and roles:
        accesses = await db.main_site_users.find(
            {"main_site_id": main_site_id, "role": {"$in": roles}}, {"_id": 0, "user_id": 1}
        ).to_list(2000)
        ids = [a["user_id"] for a in accesses]
        async for u in db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "email": 1, "name": 1}):
            recipients[u["email"]] = u
    elif audience == "global_all_users":
        async for u in db.users.find({}, {"_id": 0, "id": 1, "email": 1, "name": 1}):
            recipients[u["email"]] = u

    return list(recipients.values())


@notifications_router.post("/broadcast/audience-count")
async def get_audience_count(
    data: dict,
    current_user: dict = Depends(require_system_admin),
):
    recipients = await _resolve_broadcast_recipients(
        audience=data.get("audience", "system_admins"),
        main_site_id=data.get("main_site_id", ""),
        roles=data.get("roles", []),
    )
    return {"count": len(recipients), "sample": [r["email"] for r in recipients[:5]]}


# ── BROADCAST SEND ───────────────────────────────────────────────
@notifications_router.post("/broadcast")
async def send_broadcast(
    data: dict,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(require_system_admin),
):
    """Send a broadcast / announcement / maintenance message to selected audience."""
    title = (data.get("title") or "").strip()
    body = (data.get("body") or "").strip()
    severity = data.get("severity") or "info"
    audience = data.get("audience") or "system_admins"
    main_site_id = data.get("main_site_id") or ""
    roles = data.get("roles") or []
    show_in_app_banner = bool(data.get("show_in_app_banner", severity == "maintenance"))
    banner_starts_at = data.get("banner_starts_at")
    banner_ends_at = data.get("banner_ends_at")
    test_to_self = bool(data.get("test_to_self"))

    if not title or not body:
        raise HTTPException(status_code=400, detail="Title and body are required")
    if severity not in SEVERITY_STYLES:
        raise HTTPException(status_code=400, detail="Invalid severity")

    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        raise HTTPException(status_code=400, detail="SMTP is not configured. Configure it in Notification Settings first.")

    layout = await get_site_notification_layout(main_site_id or "global")
    site_name, site_logo = "", ""
    if main_site_id:
        site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1, "logo_url": 1})
        if site:
            site_name = site.get("name", "")
            site_logo = site.get("logo_url", "") or ""
    branding = await _get_branding_info()

    html = build_broadcast_html(
        title=title,
        body_html=body,
        severity=severity,
        site_name=site_name,
        sender_name=current_user.get("name") or current_user.get("email", ""),
        layout=layout,
        site_logo_url=site_logo,
        clara_logo_url=branding.get("brand_logo_url") or "",
    )
    subject = f"[{SEVERITY_STYLES[severity]['label']}] {title}"

    # Resolve recipients
    if test_to_self:
        recipients = [{"email": current_user["email"], "name": current_user.get("name", "")}]
    else:
        recipients = await _resolve_broadcast_recipients(audience=audience, main_site_id=main_site_id, roles=roles)

    # Persist broadcast record (always — even if no recipients) for audit trail
    broadcast_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    broadcast_record = {
        "id": broadcast_id,
        "title": title,
        "body": body,
        "severity": severity,
        "audience": audience,
        "main_site_id": main_site_id,
        "roles": roles,
        "show_in_app_banner": show_in_app_banner,
        "banner_starts_at": banner_starts_at or now,
        "banner_ends_at": banner_ends_at,
        "sent_by": current_user["id"],
        "sent_by_name": current_user.get("name") or current_user.get("email", ""),
        "sent_at": now,
        "test_to_self": test_to_self,
        "recipients_total": len(recipients),
        "recipients_sent": [],
        "recipients_failed": [],
    }
    await db.notification_broadcasts.insert_one(dict(broadcast_record))

    if not recipients:
        return {"message": "No recipients matched.", "broadcast_id": broadcast_id, "sent": 0}

    # Send in background to avoid timeout
    async def _send_all():
        sent, failed = [], []
        for rec in recipients:
            ok = await send_email_with_config(smtp_config, rec["email"], subject, html)
            (sent if ok else failed).append(rec["email"])
        await db.notification_broadcasts.update_one(
            {"id": broadcast_id},
            {"$set": {"recipients_sent": sent, "recipients_failed": failed}},
        )
        await db.notification_log.insert_one({
            "category": "broadcast",
            "event_type": "broadcast_sent",
            "details": f"{title} → {len(sent)} sent / {len(failed)} failed",
            "main_site_id": main_site_id,
            "site_name": site_name,
            "actor_name": current_user.get("name", ""),
            "actor_email": current_user.get("email", ""),
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "emails_sent": sent,
            "emails_failed": failed,
            "emails_attempted": [r["email"] for r in recipients],
            "broadcast_id": broadcast_id,
        })

    background_tasks.add_task(_send_all)

    return {
        "message": "Broadcast queued",
        "broadcast_id": broadcast_id,
        "queued": len(recipients),
        "show_in_app_banner": show_in_app_banner,
    }


# ── ACTIVE IN-APP BANNER (read by frontend on every page) ────────
@notifications_router.get("/active-banner")
async def get_active_banner(
    main_site_id: str = "",
    current_user: dict = Depends(get_current_user),
):
    """Return active in-app banners visible to the current user."""
    now = datetime.now(timezone.utc).isoformat()
    query = {
        "show_in_app_banner": True,
        "$or": [{"banner_ends_at": None}, {"banner_ends_at": {"$gt": now}}, {"banner_ends_at": ""}],
    }
    site_filter = []
    if main_site_id:
        site_filter.append({"main_site_id": main_site_id})
    site_filter.append({"main_site_id": ""})
    query["$and"] = [{"$or": site_filter}]

    cursor = db.notification_broadcasts.find(query, {"_id": 0}).sort("banner_starts_at", -1).limit(5)
    banners = []
    async for b in cursor:
        banners.append({
            "id": b["id"],
            "title": b["title"],
            "body": b["body"],
            "severity": b["severity"],
            "banner_ends_at": b.get("banner_ends_at"),
        })
    return banners


@notifications_router.delete("/active-banner/{broadcast_id}")
async def deactivate_banner(
    broadcast_id: str,
    current_user: dict = Depends(require_system_admin),
):
    """Remove a broadcast's in-app banner (does not unsend the email)."""
    res = await db.notification_broadcasts.update_one(
        {"id": broadcast_id},
        {"$set": {"show_in_app_banner": False}},
    )
    if res.matched_count == 0:
        raise HTTPException(status_code=404, detail="Broadcast not found")
    return {"message": "Banner deactivated"}


@notifications_router.get("/broadcasts")
async def list_broadcasts(
    limit: int = 50,
    current_user: dict = Depends(require_system_admin),
):
    cursor = db.notification_broadcasts.find({}, {"_id": 0}).sort("sent_at", -1).limit(limit)
    out = []
    async for b in cursor:
        out.append(b)
    return out


# ── HARDCODED SYSTEM ADMIN EMAIL — always receives all alerts ──
SYSTEM_ADMIN_EMAIL = "clara.global@koodh.com"


# ── TRIGGER NOTIFICATION (internal helper, called from other routers) ──
async def trigger_notification(
    category: str,
    event_type: str,
    details: str,
    main_site_id: str = "",
    site_name: str = "",
    actor_name: str = "",
    actor_email: str = "",
):
    """Trigger a notification: log it and send real-time emails if configured."""
    now = datetime.now(timezone.utc).isoformat()

    # Log the event for daily summaries
    await db.notification_log.insert_one({
        "category": category,
        "event_type": event_type,
        "details": details,
        "main_site_id": main_site_id,
        "site_name": site_name,
        "actor_name": actor_name,
        "actor_email": actor_email,
        "timestamp": now,
        "emails_sent": [],
        "emails_failed": [],
        "emails_attempted": [],
    })

    # Check if SMTP is configured
    smtp_config = await get_mail_config()
    if not smtp_config or not mail_ready(smtp_config):
        return

    branding = await _get_branding_info()
    html = build_notification_html(event_type, category, details, site_name, actor_name, brand_name=branding["brand_name"], brand_logo_url=branding["brand_logo_url"])
    subject = f"Clara Global Protect: {event_type}"

    emails_sent = []
    emails_failed = []
    emails_attempted = []

    # ── Role-based notifications ──
    role_settings = None
    if main_site_id:
        role_settings = await db.notification_config.find_one(
            {"type": "role_notifications", "main_site_id": main_site_id}, {"_id": 0}
        )
    if not role_settings:
        role_settings = await db.notification_config.find_one(
            {"type": "role_notifications", "main_site_id": "global"}, {"_id": 0}
        )
    if not role_settings:
        role_settings = await db.notification_config.find_one(
            {"type": "role_notifications", "main_site_id": {"$exists": False}}, {"_id": 0}
        )

    if role_settings:
        roles_config = role_settings.get("roles", {})
        target_roles = []
        for role_slug, role_cfg in roles_config.items():
            cats = role_cfg.get("categories", [])
            mode = role_cfg.get("mode", "daily")
            if category in cats and mode in ("realtime", "both"):
                target_roles.append(role_slug)

        if target_roles:
            query = {}
            if main_site_id:
                accesses = await db.main_site_users.find(
                    {"main_site_id": main_site_id, "role": {"$in": target_roles}},
                    {"_id": 0, "user_id": 1},
                ).to_list(200)
                user_ids = [a["user_id"] for a in accesses]
                if user_ids:
                    query = {"id": {"$in": user_ids}}
            else:
                query = {"is_network_admin": True}

            if query:
                users = await db.users.find(query, {"_id": 0, "id": 1, "email": 1, "name": 1, "preferences": 1}).to_list(200)
                for user in users:
                    if user["email"] == actor_email or prefs_of(user):
                        continue
                    emails_attempted.append(user["email"])
                    success = await send_email_with_config(smtp_config, user["email"], subject, html)
                    if success:
                        emails_sent.append(user["email"])
                    else:
                        emails_failed.append(user["email"])

    # ── People who picked their own alerts in their profile ──
    for user in await users_with_prefs("instant"):
        if user["email"] in emails_attempted or user["email"] == actor_email:
            continue
        if await wants_event(user, category, main_site_id, "instant", NOTIFICATION_CATEGORIES):
            emails_attempted.append(user["email"])
            if await send_email_with_config(smtp_config, user["email"], subject, html):
                emails_sent.append(user["email"])
            else:
                emails_failed.append(user["email"])

    # ── System Admin Email: ALWAYS send to hardcoded admin + DB-configured alert ──
    admin_emails = {SYSTEM_ADMIN_EMAIL}

    # Also include DB-configured system alert email
    system_alert = await db.notification_config.find_one({"type": "system_alert"}, {"_id": 0})
    if system_alert and system_alert.get("enabled") and system_alert.get("email"):
        sa_mode = system_alert.get("mode", "both")
        if sa_mode in ("realtime", "both"):
            admin_emails.add(system_alert["email"])

    for admin_email in admin_emails:
        if admin_email not in emails_sent and admin_email not in emails_failed and admin_email != actor_email:
            emails_attempted.append(admin_email)
            success = await send_email_with_config(smtp_config, admin_email, subject, html)
            if success:
                emails_sent.append(admin_email)
            else:
                emails_failed.append(admin_email)

    # Update log with delivery results
    update_fields = {"emails_attempted": emails_attempted}
    if emails_sent:
        update_fields["emails_sent"] = emails_sent
    if emails_failed:
        update_fields["emails_failed"] = emails_failed
    if update_fields:
        await db.notification_log.update_one(
            {"timestamp": now, "event_type": event_type},
            {"$set": update_fields},
        )
