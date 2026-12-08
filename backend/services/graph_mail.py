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


async def app_credentials() -> dict:
    """Server env first (so admins only have to sign in), then a saved override."""
    cid = os.environ.get("MS_GRAPH_CLIENT_ID", "")
    secret = os.environ.get("MS_GRAPH_CLIENT_SECRET", "")
    tenant = os.environ.get("MS_GRAPH_TENANT", "common")
    if cid and secret:
        return {"client_id": cid, "client_secret": secret, "tenant": tenant, "source": "server"}
    doc = await db.notification_config.find_one({"type": "graph_app"}, {"_id": 0}) or {}
    if doc.get("client_id") and doc.get("client_secret"):
        return {
            "client_id": doc["client_id"],
            "client_secret": decrypt(doc["client_secret"]),
            "tenant": doc.get("tenant") or "common",
            "source": "saved",
        }
    return {}


async def graph_connection() -> Optional[dict]:
    doc = await db.notification_config.find_one({"type": "graph_mail"}, {"_id": 0})
    return doc if doc and doc.get("refresh_token") and doc.get("active", True) else None


async def get_mail_config() -> Optional[dict]:
    """The mail setup Clara should use right now: Microsoft Graph when connected, else SMTP."""
    graph = await graph_connection()
    if graph:
        return {**graph, "provider": "graph"}
    return await db.notification_config.find_one({"type": "smtp"}, {"_id": 0})


def mail_ready(config: Optional[dict]) -> bool:
    if not config:
        return False
    if config.get("provider") == "graph":
        return bool(config.get("refresh_token"))
    return bool(config.get("password"))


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


async def _access_token(config: dict) -> str:
    expires = config.get("expires_at")
    if config.get("access_token") and expires and datetime.fromisoformat(expires) > datetime.now(timezone.utc):
        return decrypt(config["access_token"])

    creds = await app_credentials()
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
        await db.notification_config.update_one({"type": "graph_mail"}, {"$set": {"last_error": err}})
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
    await db.notification_config.update_one({"type": "graph_mail"}, {"$set": update})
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
        await db.notification_config.update_one({"type": "graph_mail"}, {"$set": {"last_error": detail}})
        return False
    except Exception as e:
        log.error("Graph mail to %s failed: %s", to_email, e)
        return False
