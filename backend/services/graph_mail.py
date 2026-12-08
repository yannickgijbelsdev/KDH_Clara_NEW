"""Send Clara's emails through Microsoft Graph instead of SMTP.

An admin signs in once with the mailbox Clara should send from. Clara keeps the
refresh token (encrypted) and sends with `/me/sendMail`. No SMTP host, port or
app password involved.
"""
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx

from database import db
from services.security.encryption import decrypt, encrypt

log = logging.getLogger(__name__)

GRAPH = "https://graph.microsoft.com/v1.0"
SCOPES = "offline_access openid profile email User.Read Mail.Send"
TIMEOUT = httpx.Timeout(20.0, connect=10.0)


def _authority(tenant: str) -> str:
    return f"https://login.microsoftonline.com/{tenant or 'common'}/oauth2/v2.0"


GLOBAL = {"main_site_id": {"$exists": False}}


async def app_credentials(main_site_id: Optional[str] = None) -> dict:
    """The Microsoft app to sign in with.

    For a site: that site's own app (each organisation registers its own).
    Clara-wide: server env first (so admins only have to sign in), then a saved override.
    """
    if main_site_id:
        doc = await db.notification_config.find_one({"type": "graph_app", "main_site_id": main_site_id}, {"_id": 0}) or {}
        if doc.get("client_id") and doc.get("client_secret"):
            return {"client_id": doc["client_id"], "client_secret": decrypt(doc["client_secret"]),
                    "tenant": doc.get("tenant") or "common", "source": "site", "main_site_id": main_site_id}
        return {}
    cid = os.environ.get("MS_GRAPH_CLIENT_ID", "")
    secret = os.environ.get("MS_GRAPH_CLIENT_SECRET", "")
    tenant = os.environ.get("MS_GRAPH_TENANT", "common")
    if cid and secret:
        return {"client_id": cid, "client_secret": secret, "tenant": tenant, "source": "server"}
    doc = await db.notification_config.find_one({"type": "graph_app", **GLOBAL}, {"_id": 0}) or {}
    if doc.get("client_id") and doc.get("client_secret"):
        return {
            "client_id": doc["client_id"],
            "client_secret": decrypt(doc["client_secret"]),
            "tenant": doc.get("tenant") or "common",
            "source": "saved",
        }
    return {}


async def graph_connection() -> Optional[dict]:
    doc = await db.notification_config.find_one({"type": "graph_mail", **GLOBAL}, {"_id": 0})
    return doc if doc and doc.get("refresh_token") and doc.get("active", True) else None


async def personal_connection(user_id: str) -> Optional[dict]:
    """Someone's own Microsoft 365 sign-in: their Clara emails come through their mailbox."""
    doc = await db.notification_config.find_one({"type": "graph_user", "user_id": user_id}, {"_id": 0})
    return doc if doc and doc.get("refresh_token") and doc.get("active", True) else None


async def personal_connection_for_email(email: str) -> Optional[dict]:
    if not email:
        return None
    user = await db.users.find_one({"email": email.strip().lower()}, {"_id": 0, "id": 1})
    if not user:
        user = await db.users.find_one({"email": email.strip()}, {"_id": 0, "id": 1})
    return await personal_connection(user["id"]) if user else None


_smtp_purged = False


async def _purge_smtp():
    """SMTP (username + password) is no longer supported: remove stored credentials once."""
    global _smtp_purged
    if _smtp_purged:
        return
    res = await db.notification_config.delete_many({"type": "smtp"})
    if res.deleted_count:
        log.warning("Removed %d stored SMTP configuration(s); Clara only sends through Microsoft 365 now.", res.deleted_count)
    _smtp_purged = True


async def get_mail_config() -> Optional[dict]:
    """The mail setup Clara should use right now: Clara's Microsoft 365 mailbox when
    connected. Without it, people who connected their own Microsoft 365 still get mail."""
    graph = await graph_connection()
    if graph:
        return {**graph, "provider": "graph"}
    await _purge_smtp()
    if await db.notification_config.find_one({"type": "graph_user", "active": {"$ne": False}}, {"_id": 1}):
        return {"provider": "personal_only"}
    return None


def mail_ready(config: Optional[dict]) -> bool:
    if not config:
        return False
    if config.get("provider") == "graph":
        return bool(config.get("refresh_token"))
    return config.get("provider") == "personal_only"


def authorize_url(creds: dict, redirect_uri: str, state: str) -> str:
    from urllib.parse import urlencode
    return f"{_authority(creds['tenant'])}/authorize?" + urlencode({
        "client_id": creds["client_id"],
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "response_mode": "query",
        "scope": SCOPES,
        "state": state,
        "prompt": "select_account",
    })


async def exchange_code(creds: dict, code: str, redirect_uri: str) -> dict:
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(f"{_authority(creds['tenant'])}/token", data={
            "client_id": creds["client_id"],
            "client_secret": creds["client_secret"],
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": redirect_uri,
            "scope": SCOPES,
        })
        resp.raise_for_status()
        tokens = resp.json()
        me = await client.get(f"{GRAPH}/me", params={"$select": "displayName,mail,userPrincipalName"},
                              headers={"Authorization": f"Bearer {tokens['access_token']}"})
        me.raise_for_status()
        profile = me.json()
    now = datetime.now(timezone.utc)
    return {
        "type": "graph_mail",
        "active": True,
        "account": profile.get("mail") or profile.get("userPrincipalName"),
        "account_name": profile.get("displayName"),
        "refresh_token": encrypt(tokens["refresh_token"]),
        "access_token": encrypt(tokens["access_token"]),
        "expires_at": (now + timedelta(seconds=int(tokens.get("expires_in", 3600)) - 120)).isoformat(),
        "connected_at": now.isoformat(),
        "last_error": None,
    }


def _doc_filter(config: dict) -> dict:
    """Where this connection is stored: someone's own one, or Clara's."""
    if config.get("type") == "graph_user":
        return {"type": "graph_user", "user_id": config["user_id"]}
    return {"type": "graph_mail", **GLOBAL}


async def _access_token(config: dict) -> str:
    expires = config.get("expires_at")
    if config.get("access_token") and expires and datetime.fromisoformat(expires) > datetime.now(timezone.utc):
        return decrypt(config["access_token"])

    creds = await app_credentials(config.get("main_site_id") if config.get("type") == "graph_user" else None)
    if not creds:
        raise RuntimeError("Microsoft app is not configured")
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(f"{_authority(creds['tenant'])}/token", data={
            "client_id": creds["client_id"],
            "client_secret": creds["client_secret"],
            "grant_type": "refresh_token",
            "refresh_token": decrypt(config["refresh_token"]),
            "scope": SCOPES,
        })
    if resp.status_code >= 400:
        err = (resp.json() or {}).get("error_description", resp.text)[:300] if resp.content else resp.text
        await db.notification_config.update_one(_doc_filter(config), {"$set": {"last_error": err}})
        raise RuntimeError(f"Microsoft sign-in expired: {err}")
    tokens = resp.json()
    update = {
        "access_token": encrypt(tokens["access_token"]),
        "expires_at": (datetime.now(timezone.utc) + timedelta(seconds=int(tokens.get("expires_in", 3600)) - 120)).isoformat(),
        "last_error": None,
    }
    # Microsoft rotates refresh tokens; keep the newest one.
    if tokens.get("refresh_token"):
        update["refresh_token"] = encrypt(tokens["refresh_token"])
    await db.notification_config.update_one(_doc_filter(config), {"$set": update})
    config.update(update)
    return tokens["access_token"]


async def send_via_graph(config: dict, to_email: str, subject: str, html_body: str) -> bool:
    try:
        token = await _access_token(config)
        message = {
            "subject": subject,
            "body": {"contentType": "HTML", "content": html_body},
            "toRecipients": [{"emailAddress": {"address": to_email}}],
        }
        async with httpx.AsyncClient(timeout=TIMEOUT) as client:
            resp = await client.post(
                f"{GRAPH}/me/sendMail",
                json={"message": message, "saveToSentItems": bool(config.get("save_to_sent"))},
                headers={"Authorization": f"Bearer {token}"},
            )
        if resp.status_code == 202:
            log.info("Mail sent via Graph to %s: %s", to_email, subject)
            return True
        detail = resp.text[:300]
        log.error("Graph sendMail failed for %s (%s): %s", to_email, resp.status_code, detail)
        await db.notification_config.update_one(_doc_filter(config), {"$set": {"last_error": detail}})
        return False
    except Exception as e:
        log.error("Graph mail to %s failed: %s", to_email, e)
        return False
