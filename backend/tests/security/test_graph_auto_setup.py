"""Creating the Microsoft Entra app for Clara's mail automatically (device code sign-in)."""
import asyncio
import base64
import json

import httpx

from helpers import auth
from services import graph_setup
from services.security.encryption import decrypt


def _token(tid="tenant-123"):
    claims = base64.urlsafe_b64encode(json.dumps({"tid": tid}).encode()).decode().rstrip("=")
    return f"x.{claims}.y"


def _fake_microsoft(monkeypatch, *, signed_in=True, consent_ok=True, calls=None):
    calls = calls if calls is not None else []

    def handler(req: httpx.Request):
        calls.append((req.method, req.url.path, json.loads(req.content) if req.content and req.method == "POST" and "graph" in req.url.host else None))
        p = req.url.path
        if p.endswith("/devicecode"):
            return httpx.Response(200, json={"device_code": "dc", "user_code": "ABCD-EFGH", "verification_uri": "https://microsoft.com/devicelogin", "expires_in": 900, "interval": 5})
        if p.endswith("/token"):
            if not signed_in:
                return httpx.Response(400, json={"error": "authorization_pending"})
            return httpx.Response(200, json={"access_token": _token()})
        if p == "/v1.0/servicePrincipals" and req.method == "GET":
            scopes = [{"value": v, "id": f"id-{v}"} for v in graph_setup.MAIL_SCOPES]
            return httpx.Response(200, json={"value": [{"id": "graph-sp", "oauth2PermissionScopes": scopes}]})
        if p == "/v1.0/applications":
            return httpx.Response(201, json={"id": "app-obj", "appId": "client-abc"})
        if p == "/v1.0/applications/app-obj/addPassword":
            return httpx.Response(200, json={"secretText": "s3cret"})
        if p == "/v1.0/servicePrincipals":
            return httpx.Response(201, json={"id": "clara-sp"})
        if p == "/v1.0/oauth2PermissionGrants":
            return httpx.Response(201, json={}) if consent_ok else httpx.Response(403, json={"error": {"code": "Authorization_RequestDenied"}})
        return httpx.Response(404)

    monkeypatch.setattr(graph_setup, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return calls


def _sysadmin(db):
    asyncio.run(db.users.update_one({"id": "net-admin"}, {"$set": {"is_system_admin": True}}))


def test_creates_and_saves_the_app(client, tokens, db, monkeypatch):
    _sysadmin(db)
    calls = _fake_microsoft(monkeypatch)
    h = auth(tokens["network_admin"])
    start = client.post("/api/notifications/graph/auto-setup", headers=h).json()
    assert start["user_code"] == "ABCD-EFGH" and "device_code" not in start
    r = client.post(f"/api/notifications/graph/auto-setup/{start['setup_id']}/poll", headers=h).json()
    assert r["status"] == "done" and r["consent_granted"]

    app = asyncio.run(db.notification_config.find_one({"type": "graph_app"}))
    assert app["client_id"] == "client-abc" and app["tenant"] == "tenant-123" and decrypt(app["client_secret"]) == "s3cret"
    created = next(body for m, p, body in calls if p == "/v1.0/applications")
    assert created["signInAudience"] == "AzureADMyOrg"
    assert created["web"]["redirectUris"][0].endswith("/api/notifications/graph/callback")
    assert {a["id"] for a in created["requiredResourceAccess"][0]["resourceAccess"]} == {f"id-{s}" for s in graph_setup.MAIL_SCOPES}
    assert client.get("/api/notifications/graph/status", headers=h).json()["app_ready"] is True
    # The sign-in code is gone once done.
    assert asyncio.run(db.notification_config.find_one({"type": "graph_setup"}))["device_code"] is None


def test_waits_while_not_signed_in_and_works_without_consent_rights(client, tokens, db, monkeypatch):
    _sysadmin(db)
    _fake_microsoft(monkeypatch, signed_in=False)
    h = auth(tokens["network_admin"])
    sid = client.post("/api/notifications/graph/auto-setup", headers=h).json()["setup_id"]
    assert client.post(f"/api/notifications/graph/auto-setup/{sid}/poll", headers=h).json()["status"] == "pending"
    _fake_microsoft(monkeypatch, consent_ok=False)
    r = client.post(f"/api/notifications/graph/auto-setup/{sid}/poll", headers=h).json()
    assert r["status"] == "done" and r["consent_granted"] is False


def test_only_system_admins(client, tokens, db, monkeypatch):
    _fake_microsoft(monkeypatch)
    assert client.post("/api/notifications/graph/auto-setup", headers=auth(tokens["network_admin"])).status_code == 403
    _sysadmin(db)
    sid = client.post("/api/notifications/graph/auto-setup", headers=auth(tokens["network_admin"])).json()["setup_id"]
    # Someone else can't pick up another admin's setup.
    r = client.post(f"/api/notifications/graph/auto-setup/{sid}/poll", headers=auth(tokens["admin_a"]))
    assert r.status_code == 403


def test_rerun_fixes_the_reply_url_of_the_app_it_made(client, tokens, db, monkeypatch):
    monkeypatch.setenv("PUBLIC_API_BASE", "http://clr.koodh.com")  # made https by public_base
    _sysadmin(db)
    calls = _fake_microsoft(monkeypatch)
    h = auth(tokens["network_admin"])
    # An app made earlier, registered with the old http address.
    asyncio.run(db.notification_config.insert_one({"type": "graph_app", "client_id": "client-old", "client_secret": "x",
                                                    "tenant": "t", "created_automatically": True, "app_object_id": "app-old"}))
    assert client.get("/api/notifications/graph/status", headers=h).json()["app_needs_fix"] is True

    import routers  # noqa: F401
    orig = graph_setup._client

    def with_patch():
        c = orig()
        handler = c._transport.handler

        def h2(req):
            if req.url.path == "/v1.0/applications/app-old":
                calls.append((req.method, req.url.path, json.loads(req.content) if req.content else None))
                return httpx.Response(200, json={"id": "app-old", "web": {"redirectUris": ["http://clr.koodh.com/api/notifications/graph/callback"]}})
            return handler(req)
        return httpx.AsyncClient(transport=httpx.MockTransport(h2))
    monkeypatch.setattr(graph_setup, "_client", with_patch)

    sid = client.post("/api/notifications/graph/auto-setup", headers=h).json()["setup_id"]
    r = client.post(f"/api/notifications/graph/auto-setup/{sid}/poll", headers=h).json()
    assert r["status"] == "done" and r.get("repaired")
    patch = next(body for m, p, body in calls if m == "PATCH")
    assert all(u.startswith("https://") for u in patch["web"]["redirectUris"])
    assert not any(p == "/v1.0/applications" and m == "POST" for m, p, _ in calls)  # no second app
    assert asyncio.run(db.notification_config.find_one({"type": "graph_app"}))["client_id"] == "client-old"
    assert client.get("/api/notifications/graph/status", headers=h).json()["app_needs_fix"] is False
