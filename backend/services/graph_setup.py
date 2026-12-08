"""Create Clara's Microsoft Entra app registration automatically.

Instead of registering an app by hand and pasting the IDs, an admin signs in
once with a device code (the same way `Connect-MgGraph -UseDeviceAuthentication`
works, through Microsoft's own "Microsoft Graph Command Line Tools" client).
With that sign-in Clara:

1. creates a single-tenant app with the redirect URL and the delegated
   permissions Clara's mail needs (User.Read, Mail.Send, offline_access,
   openid, profile, email),
2. adds a client secret (valid 2 years),
3. creates its service principal and, where the admin's role allows it,
   grants admin consent so nobody gets a consent screen later,
4. saves client ID, secret (encrypted) and tenant as Clara's Microsoft app.

The device-code sign-in token is only used for these calls and never stored.
"""
import base64
import json
import logging
import uuid
from datetime import datetime, timedelta, timezone

import httpx

from database import db
from services.security.encryption import decrypt, encrypt

log = logging.getLogger(__name__)

# Microsoft's first-party public client used by the Microsoft Graph PowerShell SDK / CLI.
SETUP_CLIENT_ID = "14d82eec-204b-4c2f-b7e8-296a70dab67e"
GRAPH_APP_ID = "00000003-0000-0000-c000-000000000000"
GRAPH = "https://graph.microsoft.com/v1.0"
LOGIN = "https://login.microsoftonline.com/organizations/oauth2/v2.0"
SETUP_SCOPES = ("https://graph.microsoft.com/Application.ReadWrite.All "
                "https://graph.microsoft.com/DelegatedPermissionGrant.ReadWrite.All")
MAIL_SCOPES = ["User.Read", "Mail.Send", "offline_access", "openid", "profile", "email"]
TIMEOUT = httpx.Timeout(30.0, connect=10.0)


class SetupError(Exception):
    pass


def _client() -> httpx.AsyncClient:
    return httpx.AsyncClient(timeout=TIMEOUT)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _tenant_of(token: str) -> str:
    """The tenant ID from the access token's claims (we only read it; Microsoft checks the token)."""
    try:
        part = token.split(".")[1]
        claims = json.loads(base64.urlsafe_b64decode(part + "=" * (-len(part) % 4)))
        return claims.get("tid", "")
    except Exception:
        return ""


async def start(user_id: str, main_site_id: str = None) -> dict:
    """Ask Microsoft for a device code; the admin enters it at microsoft.com/devicelogin."""
    async with _client() as http:
        r = await http.post(f"{LOGIN}/devicecode", data={"client_id": SETUP_CLIENT_ID, "scope": SETUP_SCOPES})
    data = r.json() if r.content else {}
    if r.status_code != 200 or "device_code" not in data:
        raise SetupError(data.get("error_description", "Microsoft didn't give a sign-in code").split("\r")[0])
    setup_id = uuid.uuid4().hex
    await db.notification_config.insert_one({
        "type": "graph_setup",
        "setup_id": setup_id,
        "user_id": user_id,
        "main_site_id": main_site_id,
        "device_code": encrypt(data["device_code"]),
        "interval": int(data.get("interval", 5)),
        "expires_at": (_now() + timedelta(seconds=int(data.get("expires_in", 900)))).isoformat(),
        "status": "pending",
        "created_at": _now().isoformat(),
    })
    return {
        "setup_id": setup_id,
        "user_code": data["user_code"],
        "verification_uri": data.get("verification_uri", "https://microsoft.com/devicelogin"),
        "expires_in": int(data.get("expires_in", 900)),
        "interval": int(data.get("interval", 5)),
    }


async def poll(setup_id: str, user_id: str, redirect_uri: str, display_name: str) -> dict:
    """Check whether the admin finished signing in; if so, create the app."""
    doc = await db.notification_config.find_one({"type": "graph_setup", "setup_id": setup_id, "user_id": user_id})
    if not doc:
        return {"status": "error", "message": "This setup was not found. Start again."}
    if doc.get("status") in ("done", "error"):
        return {"status": doc["status"], "message": doc.get("message", "")}
    if doc["expires_at"] < _now().isoformat():
        await _finish(setup_id, "error", "The code expired. Start again.")
        return {"status": "error", "message": "The code expired. Start again."}

    async with _client() as http:
        r = await http.post(f"{LOGIN}/token", data={
            "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
            "client_id": SETUP_CLIENT_ID,
            "device_code": decrypt(doc["device_code"]),
        })
        data = r.json() if r.content else {}
        if r.status_code != 200:
            err = data.get("error")
            if err in ("authorization_pending", "slow_down"):
                return {"status": "pending"}
            msg = {
                "authorization_declined": "The sign-in was cancelled.",
                "expired_token": "The code expired. Start again.",
            }.get(err) or (data.get("error_description") or "Microsoft refused the sign-in").split("\r")[0][:300]
            await _finish(setup_id, "error", msg)
            return {"status": "error", "message": msg}

        # Signed in: only one poll may do the creating.
        claimed = await db.notification_config.update_one(
            {"type": "graph_setup", "setup_id": setup_id, "status": "pending"}, {"$set": {"status": "creating"}})
        if not claimed.modified_count:
            return {"status": "pending"}
        app_key = {"type": "graph_app", **({"main_site_id": doc["main_site_id"]} if doc.get("main_site_id") else {"main_site_id": {"$exists": False}})}
        existing = await db.notification_config.find_one(app_key, {"_id": 0})
        try:
            if existing and existing.get("created_automatically") and existing.get("app_object_id"):
                await fix_reply_url(http, data["access_token"], existing["app_object_id"], redirect_uri)
                await db.notification_config.update_one(app_key, {"$set": {
                    "redirect_uri": redirect_uri, "updated_at": _now().isoformat()}})
                msg = "The Microsoft app's reply address is fixed. Sign in with Microsoft now."
                await _finish(setup_id, "done", msg)
                return {"status": "done", "message": msg, "app_name": display_name, "consent_granted": bool(existing.get("consent_granted")), "repaired": True}
            result = await create_app(http, data["access_token"], redirect_uri, display_name)
        except SetupError as e:
            await _finish(setup_id, "error", str(e))
            return {"status": "error", "message": str(e)}
        except Exception as e:  # network trouble and the like
            log.exception("Graph app setup failed")
            await _finish(setup_id, "error", f"Creating the app failed: {e}")
            return {"status": "error", "message": f"Creating the app failed: {e}"}

    site_fields = {"main_site_id": doc["main_site_id"], "created_by": user_id} if doc.get("main_site_id") else {}
    await db.notification_config.update_one(
        app_key,
        {"$set": {
            **site_fields,
            "type": "graph_app",
            "client_id": result["client_id"],
            "client_secret": encrypt(result["client_secret"]),
            "tenant": result["tenant"],
            "app_object_id": result["object_id"],
            "secret_expires_at": result["secret_expires_at"],
            "created_automatically": True,
            "consent_granted": result["consent_granted"],
            "redirect_uri": redirect_uri,
            "updated_at": _now().isoformat(),
        }},
        upsert=True,
    )
    msg = "App created in Microsoft Entra."
    if not result["consent_granted"]:
        msg += " Approve the permissions once when you sign in with Microsoft."
    await _finish(setup_id, "done", msg)
    return {"status": "done", "message": msg, "app_name": display_name, "consent_granted": result["consent_granted"]}


async def _finish(setup_id: str, status: str, message: str):
    await db.notification_config.update_one(
        {"type": "graph_setup", "setup_id": setup_id},
        {"$set": {"status": status, "message": message, "device_code": None, "finished_at": _now().isoformat()}},
    )


async def _call(http: httpx.AsyncClient, token: str, method: str, path: str, body=None, ok=(200, 201, 204)):
    r = await http.request(method, f"{GRAPH}{path}", json=body, headers={"Authorization": f"Bearer {token}"})
    if r.status_code not in ok:
        try:
            err = r.json().get("error", {})
            detail = err.get("message") or err.get("code")
        except Exception:
            detail = r.text[:200]
        if r.status_code == 403:
            raise SetupError("Your Microsoft account isn't allowed to create apps. Sign in as a Global or "
                             "Application Administrator.")
        raise SetupError(f"Microsoft said: {detail}")
    return r.json() if r.content else {}


async def create_app(http: httpx.AsyncClient, token: str, redirect_uri: str, display_name: str) -> dict:
    tenant = _tenant_of(token)
    if not tenant:
        raise SetupError("Sign in with a work or school account (not a personal Microsoft account).")

    # Microsoft Graph's own service principal: the permission IDs by name.
    found = await _call(http, token, "GET",
                        f"/servicePrincipals?$filter=appId eq '{GRAPH_APP_ID}'&$select=id,oauth2PermissionScopes")
    graph_sp = (found.get("value") or [None])[0]
    if not graph_sp:
        raise SetupError("Microsoft Graph wasn't found in this tenant.")
    scope_ids = {s["value"]: s["id"] for s in graph_sp.get("oauth2PermissionScopes", [])}
    missing = [s for s in MAIL_SCOPES if s not in scope_ids]
    if missing:
        raise SetupError(f"Permissions not found in this tenant: {', '.join(missing)}")

    app = await _call(http, token, "POST", "/applications", {
        "displayName": display_name,
        "signInAudience": "AzureADMyOrg",
        "notes": "Created by Clara to send email through Microsoft 365.",
        "web": {"redirectUris": [redirect_uri]},
        "requiredResourceAccess": [{
            "resourceAppId": GRAPH_APP_ID,
            "resourceAccess": [{"id": scope_ids[s], "type": "Scope"} for s in MAIL_SCOPES],
        }],
    })
    expires = _now() + timedelta(days=730)
    secret = await _call(http, token, "POST", f"/applications/{app['id']}/addPassword", {
        "passwordCredential": {"displayName": "Clara", "endDateTime": expires.isoformat().replace("+00:00", "Z")},
    })
    sp = await _call(http, token, "POST", "/servicePrincipals", {"appId": app["appId"]})

    # Admin consent for everyone in the tenant; needs an admin role, so it may not work.
    consent = True
    try:
        await _call(http, token, "POST", "/oauth2PermissionGrants", {
            "clientId": sp["id"], "consentType": "AllPrincipals", "resourceId": graph_sp["id"],
            "scope": " ".join(MAIL_SCOPES),
        })
    except SetupError as e:
        log.info("Admin consent not granted automatically: %s", e)
        consent = False

    return {
        "client_id": app["appId"],
        "object_id": app["id"],
        "client_secret": secret["secretText"],
        "secret_expires_at": expires.isoformat(),
        "tenant": tenant,
        "consent_granted": consent,
    }


async def fix_reply_url(http: httpx.AsyncClient, token: str, object_id: str, redirect_uri: str):
    """Point the app Clara created earlier at the right (https) reply address."""
    app = await _call(http, token, "GET", f"/applications/{object_id}?$select=id,web")
    uris = [u for u in ((app.get("web") or {}).get("redirectUris") or []) if u.startswith("https://")]
    if redirect_uri not in uris:
        uris.append(redirect_uri)
    await _call(http, token, "PATCH", f"/applications/{object_id}", {"web": {"redirectUris": uris}})
