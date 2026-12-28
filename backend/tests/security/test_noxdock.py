"""Koodh Support on Noxdock: Clara passes tickets on as the signed-in person, and a Noxdock agent
gets admin rights on exactly one site, only while Noxdock says the grant is active."""
import asyncio
import time

import jwt
import pytest

from helpers import SITE_A, SITE_B, auth
from services import noxdock as NX
from services.auth import create_token

SECRET = "nx-test-secret"


@pytest.fixture
def nx(monkeypatch):
    monkeypatch.setenv("NOXDOCK_URL", "https://noxdock.test")
    monkeypatch.setenv("NOXDOCK_SECRET", SECRET)
    NX._grant_cache.clear()
    calls = []
    state = {"grant_active": True}

    async def fake_customer(user, site, method, path, *, json_body=None, files=None, raw=False, page_url="", timeout=30):
        calls.append({"user": user["id"], "site": (site or {}).get("id"), "method": method, "path": path, "json": json_body,
                      "token": jwt.decode(NX.customer_token(user, site), SECRET, algorithms=["HS256"], audience="noxdock-widget")})
        if method == "POST" and path == "/tickets":
            return {"id": "nx1", "number": 7, "status": "open"}
        if method == "GET" and path == "/tickets":
            return {"tickets": [{"id": "nx1", "number": 7, "subject": "Player", "status": "in_progress", "unread": True, "agent": "Yannick",
                                 "created_at": "2026-12-15T10:00:00+00:00", "updated_at": "2026-12-15T11:00:00+00:00"}]}
        if method == "GET" and path == "/tickets/nx1":
            return {"id": "nx1", "number": 7, "subject": "Player", "status": "waiting", "unread": False, "agent": "Yannick",
                    "messages": [{"id": "m1", "by_kind": "customer", "by_name": "Admin A", "text": "Help", "attachments": [], "at": "x"},
                                 {"id": "m2", "by_kind": "staff", "by_name": "Yannick", "text": "Bezig", "attachments": [{"id": "f1", "name": "a.png", "type": "image/png", "size": 3}], "at": "y"}]}
        if method == "POST" and path.endswith("/messages"):
            return {"id": "m3"}
        return {}

    async def fake_signed(method, path, payload=None, timeout=20):
        calls.append({"signed": path})
        if path.startswith("/api/integrations/grants/") and method == "GET":
            return {"active": state["grant_active"]}
        return {"added": {"tickets": 1, "staff": 0, "announcements": 0}}

    monkeypatch.setattr(NX, "as_customer", fake_customer)
    monkeypatch.setattr(NX, "signed", fake_signed)
    return {"calls": calls, "state": state}


def test_help_panel_tickets_go_to_noxdock_as_the_signed_in_person(client, tokens, nx):
    h = auth(tokens["admin_a"], SITE_A)
    r = client.post("/api/support-tickets", json={"subject": "Player", "description": "Laadt niet"}, headers=h)
    assert r.status_code == 200 and r.json()["id"] == "nx1"
    first = nx["calls"][0]
    assert first["site"] == SITE_A and first["token"]["sub"] == "admin-a" and first["token"]["tenant"]["name"] == "Site A"
    lst = client.get("/api/support-tickets", headers=h).json()["tickets"]
    assert lst[0]["status"] == "searching" and lst[0]["user_id"] == "admin-a" and lst[0]["has_unread_user"] is True
    t = client.get("/api/support-tickets/nx1", headers=h).json()
    assert [m["sender_role"] for m in t["messages"]] == ["user", "admin"]
    assert t["messages"][1]["attachments"][0]["url"] == "/api/noxdock/files/f1"
    assert client.post("/api/support-tickets/nx1/messages", json={"text": "Dank", "attachments": [{"id": "f9", "nx": True}]}, headers=h).status_code == 200
    assert nx["calls"][-1]["json"] == {"text": "Dank", "attachments": [{"id": "f9"}]}
    # a site you don't belong to is not passed on as yours
    client.post("/api/support-tickets", json={"subject": "X", "description": "Y"}, headers=auth(tokens["admin_a"], SITE_B))
    assert nx["calls"][-1]["site"] is None


def test_widget_token_is_short_and_scoped(client, tokens, nx):
    tok = client.get("/api/noxdock/widget-token", headers=auth(tokens["editor_a"], SITE_A)).json()["token"]
    c = jwt.decode(tok, SECRET, algorithms=["HS256"], audience="noxdock-widget")
    assert c["iss"] == "clara" and c["sub"] == "editor-a" and c["exp"] - c["iat"] <= 30 * 60


def _sso(grant="g1", site=SITE_A, secret=SECRET, aud="noxdock-sso"):
    now = int(time.time())
    return jwt.encode({"aud": aud, "iss": "noxdock", "grant_id": grant, "staff": {"name": "Yannick Gijbels", "email": "yannick@koodh.com"},
                       "tenant": {"id": site, "name": "Site A"}, "ticket": {"id": "t1", "subject": "Player"}, "iat": now, "exp": now + 60}, secret, "HS256")


def test_noxdock_agent_gets_admin_on_one_site_until_the_grant_ends(client, db, nx):
    assert client.get("/api/noxdock/sso", params={"token": _sso(secret="wrong")}, follow_redirects=False).status_code == 401
    r = client.get("/api/noxdock/sso", params={"token": _sso()}, follow_redirects=False)
    assert r.status_code == 303 and "clara_session=" in r.headers.get("set-cookie", "")
    user = asyncio.run(db.users.find_one({"is_noxdock_support": True}))
    assert user["name"] == "Yannick Gijbels (Koodh Support)" and user["email"].endswith("@noxdock.invalid")
    assert not user.get("is_network_admin") and not user.get("is_system_admin")
    rights = asyncio.run(db.main_site_users.find({"user_id": user["id"]}).to_list(10))
    assert [(x["main_site_id"], x["role"]) for x in rights] == [(SITE_A, "admin")]
    sess = asyncio.run(db.sessions.find_one({"user_id": user["id"]}))
    tok, _ = create_token(user["id"], session_id=sess["id"])
    assert client.get("/api/auth/me", headers=auth(tok, SITE_A)).status_code == 200      # no Clara 2FA needed: done in Noxdock
    # the ticket is closed in Noxdock → rights and session end at the next request
    nx["state"]["grant_active"] = False
    NX._grant_cache.clear()
    assert client.get("/api/auth/me", headers=auth(tok, SITE_A)).status_code == 401
    assert asyncio.run(db.main_site_users.count_documents({"user_id": user["id"]})) == 0
    assert asyncio.run(db.sessions.find_one({"id": sess["id"]}))["active"] is False


def test_support_account_cannot_sign_in_with_a_password(client, db, nx):
    client.get("/api/noxdock/sso", params={"token": _sso()}, follow_redirects=False)
    user = asyncio.run(db.users.find_one({"is_noxdock_support": True}))
    r = client.post("/api/auth/login", json={"email": user["email"], "password": "whatever-123"}, headers={"X-Requested-With": "XMLHttpRequest"})
    assert r.status_code in (401, 403, 429)


def test_without_noxdock_nothing_changes(client, tokens, monkeypatch):
    monkeypatch.delenv("NOXDOCK_SECRET", raising=False)
    assert client.get("/api/noxdock/status", headers=auth(tokens["admin_a"])).json()["enabled"] is False
    assert client.get("/api/noxdock/sso", params={"token": _sso()}, follow_redirects=False).status_code == 404
    r = client.post("/api/support-tickets", json={"subject": "Oud", "description": "Systeem"}, headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 200 and asyncio.run(client.app and __import__("database").db.support_tickets.count_documents({})) == 1


# ── status and dev mode follow the Noxdock account ────────────────────────
def _from_noxdock(client, payload, secret=SECRET):
    import hashlib
    import hmac
    import json as _json
    body = _json.dumps(payload).encode()
    ts = int(time.time())
    msg = f"{ts}\nPOST\n/api/noxdock/sync\n{hashlib.sha256(body).hexdigest()}".encode()
    sig = hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()
    return client.post("/api/noxdock/sync", content=body, headers={"Authorization": f"Noxdock noxdock:{ts}:{sig}", "Content-Type": "application/json"})


def test_status_and_dev_mode_come_from_noxdock(client, tokens, db, nx):
    row = {"email": "NET-ADMIN@example.test", "linked": True, "status": "focus", "focus_until": "2099-01-01T10:00:00+00:00", "dev_mode": True}
    assert _from_noxdock(client, {"staff": [row]}, secret="wrong").status_code == 401
    assert client.post("/api/noxdock/sync", json={"staff": [row]}).status_code == 401
    r = _from_noxdock(client, {"staff": [row, {**row, "email": "admin-a@example.test"}]})
    assert r.status_code == 200 and r.json()["applied"] == 2
    h = auth(tokens["network_admin"], SITE_A)
    me = client.get("/api/auth/me", headers=h).json()
    assert me["dev_mode_access"] is True
    st = client.get("/api/inbox/status", headers=h).json()
    assert st["status"] == "focus" and st["focus"]["until"].startswith("2099")
    # dev mode stays for network admins only
    member = asyncio.run(db.users.find_one({"email": "admin-a@example.test"}))
    assert member["noxdock_linked"] is True and member.get("dev_mode_access") is False
    # dev mode is no longer set in Clara itself
    assert client.put("/api/support-staff/members/net-admin/dev-mode", json={"enabled": False}, headers=h).status_code == 409
    # a status change in Clara goes to Noxdock
    reported = []
    NX.report_status_later = lambda email, status, until=None: reported.append((email, status))
    client.put("/api/inbox/status", json={"status": "dnd"}, headers=h)
    assert reported and reported[-1][1] == "dnd"
    # full sync without them: no longer linked, no dev mode
    assert _from_noxdock(client, {"full": True, "staff": []}).status_code == 200
    assert client.get("/api/auth/me", headers=h).json()["dev_mode_access"] is False


def test_queue_bar_only_for_linked_accounts(client, tokens, nx):
    h = auth(tokens["network_admin"], SITE_A)
    assert client.get("/api/noxdock/queue", headers=h).json() == {"linked": False}
    assert client.get("/api/noxdock/status", headers=h).json()["linked"] is False
    _from_noxdock(client, {"staff": [{"email": "net-admin@example.test", "linked": True, "status": "online", "dev_mode": False}]})
    assert client.get("/api/noxdock/status", headers=h).json()["linked"] is True
    client.get("/api/noxdock/queue", headers=h)
    assert {"signed": "/api/integrations/queue"} in nx["calls"]


def test_photo_comes_from_noxdock_and_is_not_changed_in_clara(client, tokens, db, nx, monkeypatch):
    import base64
    from routers import noxdock as R
    stored = []

    async def fake_upload(data, key, ctype):
        stored.append((key, ctype, data))
        return {"url": f"https://s3.test/{key}"}
    import services.s3_storage as S3
    monkeypatch.setattr(S3, "is_s3_configured", lambda: True)
    monkeypatch.setattr(S3, "upload_file_to_s3", fake_upload)

    async def fake_signed(method, path, payload=None, timeout=20):
        if path == "/api/integrations/avatar":
            return {"avatar": {"type": "image/jpeg", "data": base64.b64encode(b"\xff\xd8jpeg").decode(), "hash": "abc123abc123abcd"}}
        return {}
    monkeypatch.setattr(NX, "signed", fake_signed)
    runs = []
    monkeypatch.setattr(R, "photo_later", lambda uid, email, digest: runs.append((uid, digest)))
    row = {"email": "net-admin@example.test", "linked": True, "status": "online", "dev_mode": False, "avatar_hash": "abc123abc123abcd"}
    _from_noxdock(client, {"staff": [row]})
    assert runs == [("net-admin", "abc123abc123abcd")]
    asyncio.run(R.store_photo("net-admin", "net-admin@example.test", "abc123abc123abcd"))
    u = asyncio.run(db.users.find_one({"id": "net-admin"}))
    assert stored and u["noxdock_avatar_hash"] == "abc123abc123abcd" and u["avatar_url"].startswith("https://s3.test/avatars/")
    h = auth(tokens["network_admin"], SITE_A)
    r = client.post("/api/users/net-admin/avatar", files={"file": ("a.png", b"x", "image/png")}, headers=h)
    assert r.status_code == 409


def _signed_post(client, path, payload, secret=SECRET):
    import hashlib
    import hmac
    import json as _json
    body = _json.dumps(payload).encode()
    ts = int(time.time())
    msg = f"{ts}\nPOST\n{path}\n{hashlib.sha256(body).hexdigest()}".encode()
    sig = hmac.new(secret.encode(), msg, hashlib.sha256).hexdigest()
    return client.post(path, content=body, headers={"Authorization": f"Noxdock noxdock:{ts}:{sig}", "Content-Type": "application/json"})


def test_noxdock_looks_up_accounts_and_sites_by_email(client, tokens, db, nx):
    payload = {"emails": ["ADMIN-A@example.test", "nobody@example.test", "not-an-email"]}
    assert _signed_post(client, "/api/noxdock/accounts", payload, secret="wrong").status_code == 401
    assert client.post("/api/noxdock/accounts", json=payload).status_code == 401
    r = _signed_post(client, "/api/noxdock/accounts", payload)
    assert r.status_code == 200, r.text
    acc = r.json()["accounts"]
    assert [a["email"] for a in acc] == ["admin-a@example.test"]
    assert any(t["tenant_id"] == SITE_A for t in acc[0]["tenants"])
    assert "password" not in r.text and "hash" not in r.text


def test_noxdock_lists_clara_environments(client, tokens, db, nx):
    assert client.post("/api/noxdock/tenants", json={}).status_code == 401
    assert _signed_post(client, "/api/noxdock/tenants", {}, secret="wrong").status_code == 401
    r = _signed_post(client, "/api/noxdock/tenants", {})
    assert r.status_code == 200, r.text
    ids = [t["tenant_id"] for t in r.json()["tenants"]]
    assert SITE_A in ids and r.json()["platform"] == "clara"
    name = next(t["tenant_name"] for t in r.json()["tenants"] if t["tenant_id"] == SITE_A)
    r2 = _signed_post(client, "/api/noxdock/tenants", {"q": name[:4]})
    assert SITE_A in [t["tenant_id"] for t in r2.json()["tenants"]]
    assert _signed_post(client, "/api/noxdock/tenants", {"q": "zzz-nothing-like-this"}).json()["tenants"] == []


def test_sign_in_on_own_account_from_noxdock(client, db, nx):
    import time as _t
    import uuid as _u
    import asyncio as _aio
    _run = _aio.run
    now = int(_t.time())

    def tok(email, **kw):
        c = {"aud": "noxdock-login", "iss": "noxdock", "email": email, "sub": "s1", "jti": _u.uuid4().hex, "iat": now, "exp": now + 60, **kw}
        return jwt.encode(c, SECRET, algorithm="HS256")
    email = "admin-a@example.test"
    # not linked to a Noxdock colleague yet: refused
    r = client.get("/api/noxdock/login", params={"token": tok(email)}, follow_redirects=False)
    assert r.status_code == 403
    _run(db.users.update_one({"email": email}, {"$set": {"noxdock_linked": True}}))
    good = tok(email)
    r = client.get("/api/noxdock/login", params={"token": good}, follow_redirects=False)
    assert r.status_code == 303 and r.headers["location"] == "/" and "set-cookie" in r.headers
    assert client.get("/api/noxdock/login", params={"token": good}, follow_redirects=False).status_code == 401   # once only
    bad = jwt.encode({"aud": "noxdock-login", "iss": "noxdock", "email": email, "jti": "x", "iat": now, "exp": now + 60}, "wrong", algorithm="HS256")
    assert client.get("/api/noxdock/login", params={"token": bad}, follow_redirects=False).status_code == 401
    sso = jwt.encode({"aud": "noxdock-sso", "iss": "noxdock", "email": email, "jti": "y", "iat": now, "exp": now + 60}, SECRET, algorithm="HS256")
    assert client.get("/api/noxdock/login", params={"token": sso}, follow_redirects=False).status_code == 401      # a support link is not a login
    long = jwt.encode({"aud": "noxdock-login", "iss": "noxdock", "email": email, "jti": "z", "iat": now, "exp": now + 3600}, SECRET, algorithm="HS256")
    assert client.get("/api/noxdock/login", params={"token": long}, follow_redirects=False).status_code == 401
    _run(db.users.update_one({"email": email}, {"$set": {"is_blocked": True}}))
    assert client.get("/api/noxdock/login", params={"token": tok(email)}, follow_redirects=False).status_code == 403


def test_staff_password_sign_in_closed_once_linked(client, db, nx, monkeypatch):
    import uuid as _u
    from services.auth import hash_password
    team = asyncio.run(db.teams.find_one({}, {"_id": 0, "id": 1})) or {"id": "t-test"}
    uid = str(_u.uuid4())
    asyncio.run(db.users.insert_one({"id": uid, "email": "lien@koodh.com", "name": "Lien", "role": "admin", "team_id": team["id"],
                                     "password_hash": hash_password("Sterk-Wachtwoord-1"), "noxdock_linked": True,
                                     "created_at": "2026-01-01T00:00:00+00:00"}))
    h = {"X-Requested-With": "XMLHttpRequest"}
    r = client.post("/api/auth/login", json={"email": "lien@koodh.com", "password": "Sterk-Wachtwoord-1"}, headers=h)
    assert r.status_code == 403 and "Noxdock" in r.json()["detail"]
    r = client.post("/api/auth/login", json={"email": "lien@koodh.com", "password": "fout"}, headers=h)
    assert r.status_code == 401                                   # a wrong password says nothing about Noxdock
    monkeypatch.delenv("NOXDOCK_SECRET")                          # without the Noxdock link nothing is closed
    r = client.post("/api/auth/login", json={"email": "lien@koodh.com", "password": "Sterk-Wachtwoord-1"}, headers=h)
    assert not (r.status_code == 403 and "Noxdock" in r.text)


# ── network admins and Koodh Support only through Noxdock ─────────────────
@pytest.fixture
def staff(client, db, nx):
    """Sign somebody in from Noxdock; every test starts with the other ways still open."""
    import uuid as _u
    NX._closed.update(at=0.0, value=False)

    def sign_in(email, **claims):
        now = int(time.time())
        t = jwt.encode({"aud": "noxdock-login", "iss": "noxdock", "email": email, "sub": "s1", "jti": _u.uuid4().hex, "iat": now, "exp": now + 60, **claims},
                       SECRET, algorithm="HS256")
        r = client.get("/api/noxdock/login", params={"token": t}, follow_redirects=False)
        sid = None
        if r.status_code == 303:
            u = asyncio.run(db.users.find_one({"email": email}))
            s = asyncio.run(db.sessions.find({"user_id": u["id"], "auth_method": "noxdock_login"}).sort("started_at", -1).to_list(1))[0]
            sid = create_token(u["id"], session_id=s["id"])[0]
        return r, sid
    yield sign_in
    NX._closed.update(at=0.0, value=False)


def _link(db, email, on=True):
    asyncio.run(db.users.update_one({"email": email}, {"$set": {"noxdock_linked": True}} if on else {"$unset": {"noxdock_linked": ""}}))


def test_every_other_way_closes_after_the_first_noxdock_sign_in(client, db, tokens, staff):
    from services.auth import hash_password
    x = {"X-Requested-With": "XMLHttpRequest"}
    asyncio.run(db.users.update_many({"email": {"$in": ["net-admin@example.test", "admin-a@example.test"]}},
                                     {"$set": {"password_hash": hash_password("Sterk-Wachtwoord-1")}}))
    old = auth(tokens["network_admin"], SITE_A)
    assert client.get("/api/auth/me", headers=old).status_code == 200                  # nothing closed before it works
    # a colleague who only has a site closes nothing for the network admins
    _link(db, "admin-a@example.test")
    assert staff("admin-a@example.test")[0].status_code == 303
    assert client.get("/api/auth/me", headers=old).status_code == 200
    _link(db, "admin-a@example.test", on=False)

    _link(db, "net-admin@example.test")
    r, tok = staff("net-admin@example.test")
    assert r.status_code == 303 and client.get("/api/auth/me", headers=auth(tok)).status_code == 200
    # the password session of before is over, and the password no longer works
    assert client.get("/api/auth/me", headers=old).status_code == 401
    _link(db, "net-admin@example.test", on=False)
    r = client.post("/api/auth/login", json={"email": "net-admin@example.test", "password": "Sterk-Wachtwoord-1"}, headers=x)
    assert r.status_code == 403 and "Noxdock" in r.json()["detail"] and "linked" in r.json()["detail"]
    assert client.get("/api/auth/me", headers=auth(tok)).status_code == 401            # not linked anymore: out
    # admins of one site keep their own password and session
    assert client.get("/api/auth/me", headers=auth(tokens["admin_a"], SITE_A)).status_code == 200
    r = client.post("/api/auth/login", json={"email": "admin-a@example.test", "password": "Sterk-Wachtwoord-1"}, headers=x)
    assert r.status_code == 200 and r.json()["requires_2fa"] is True


def test_support_staff_without_network_rights_are_closed_too(client, db, tokens, staff):
    asyncio.run(db.settings.insert_one({"_id": "noxdock_signin", "closed_at": "2026-12-28T00:00:00+00:00"}))
    h = auth(tokens["editor_a"], SITE_A)
    assert client.get("/api/auth/me", headers=h).status_code == 200
    asyncio.run(db.users.update_one({"id": "editor-a"}, {"$set": {"is_support_staff": True}}))
    assert client.get("/api/auth/me", headers=h).status_code == 401


def test_a_refresh_and_an_exchange_token_open_no_side_door(client, db, tokens, staff):
    from services.security import session_cookies as SC
    x = {"X-Requested-With": "XMLHttpRequest"}
    made = client.post("/api/auth/exchange-token/create", json={}, headers=auth(tokens["network_admin"])).json()["exchange_token"]   # made with a password session
    _link(db, "net-admin@example.test")
    r, tok = staff("net-admin@example.test")
    red = client.post("/api/auth/exchange-token/redeem", json={"exchange_token": made}, headers=x)
    if red.status_code == 200:
        assert client.get("/api/auth/me", headers=auth(red.json()["token"])).status_code == 401
    # from a Noxdock session it stays a Noxdock session
    made = client.post("/api/auth/exchange-token/create", json={}, headers=auth(tok)).json()["exchange_token"]
    red = client.post("/api/auth/exchange-token/redeem", json={"exchange_token": made}, headers=x).json()
    assert client.get("/api/auth/me", headers=auth(red["token"])).status_code == 200
    # the cookie of an old password session gives no new access token and ends that session
    pw = asyncio.run(db.sessions.find_one({"user_id": "net-admin", "auth_method": {"$nin": ["noxdock_login"]}, "active": True}))
    import jwt as _j
    from database import JWT_ALGORITHM, JWT_SECRET
    for s, want in ((pw, 401), (asyncio.run(db.sessions.find_one({"user_id": "net-admin", "auth_method": "noxdock_login"})), 200)):
        exp = time.time() + 3600
        asyncio.run(db.sessions.update_one({"id": s["id"]}, {"$set": {"last_active": __import__("datetime").datetime.now(__import__("datetime").timezone.utc).isoformat()}}))
        c = _j.encode({"type": "refresh", "session_id": s["id"], "user_id": "net-admin", "exp": exp}, JWT_SECRET, algorithm=JWT_ALGORITHM)
        r = client.post("/api/auth/refresh", headers={**x, "Cookie": f"{SC.COOKIE_NAME}={c}"})
        assert r.status_code == want, r.text
    assert asyncio.run(db.sessions.find_one({"id": pw["id"]}))["active"] is False


def test_a_site_admin_cannot_borrow_network_rights(client, db, tokens, staff):
    """Switching to another user from a password session gives no network rights either."""
    asyncio.run(db.settings.insert_one({"_id": "noxdock_signin", "closed_at": "2026-12-28T00:00:00+00:00"}))
    s = asyncio.run(db.sessions.find_one({"user_id": "admin-a", "active": True}))
    borrowed, _ = create_token("net-admin", session_id=s["id"], impersonated_by="admin-a")
    assert client.get("/api/auth/me", headers=auth(borrowed)).status_code == 401
    other, _ = create_token("editor-a", session_id=s["id"], impersonated_by="admin-a")
    assert client.get("/api/auth/me", headers=auth(other, SITE_A)).status_code == 200


def test_ai_connector_of_staff_needs_a_noxdock_colleague(client, db, tokens, staff):
    from routers import mcp
    asyncio.run(db.mcp_tokens.insert_one({"id": "m1", "user_id": "net-admin", "token_hash": mcp._hash("clr_x"), "expires_at": "2099-01-01T00:00:00+00:00"}))
    assert asyncio.run(mcp._user_for_token("clr_x"))["id"] == "net-admin"
    asyncio.run(db.settings.insert_one({"_id": "noxdock_signin", "closed_at": "2026-12-28T00:00:00+00:00"}))
    NX._closed.update(at=0.0, value=False)
    assert asyncio.run(mcp._user_for_token("clr_x")) is None
    _link(db, "net-admin@example.test")
    assert asyncio.run(mcp._user_for_token("clr_x"))["id"] == "net-admin"


def test_no_second_factor_or_new_password_asked_after_noxdock(client, db, staff):
    asyncio.run(db.users.update_one({"id": "net-admin"}, {"$set": {"noxdock_linked": True, "totp_enabled": False, "force_password_change": True}}))
    _, tok = staff("net-admin@example.test")
    me = client.get("/api/auth/me", headers=auth(tok))
    assert me.status_code == 200 and me.json()["force_2fa"] is False and me.json()["force_password_change"] is False
    assert client.get("/api/inbox/status", headers=auth(tok, SITE_A)).status_code == 200


def test_start_page_and_the_way_back(client, db, staff, monkeypatch):
    assert client.get("/api/noxdock/start").json() == {"enabled": True, "url": "https://noxdock.test/open/clara"}
    _link(db, "net-admin@example.test")
    assert staff("net-admin@example.test", next="/network?tab=sites")[0].headers["location"] == "/network?tab=sites"
    for bad in ("https://evil.test", "//evil.test", "/\\evil.test", "javascript:alert(1)", "/x\r\nSet-Cookie: a=b", 7):
        assert staff("net-admin@example.test", next=bad)[0].headers["location"] == "/"
    monkeypatch.delenv("NOXDOCK_SECRET")
    assert client.get("/api/noxdock/start").json() == {"enabled": False, "url": None}


def test_the_browser_of_a_colleague_is_remembered_for_all_koodh_apps(client, db, staff):
    _link(db, "net-admin@example.test")
    now = int(time.time())
    t = jwt.encode({"aud": "noxdock-login", "iss": "noxdock", "email": "net-admin@example.test", "jti": "mark", "iat": now, "exp": now + 60}, SECRET, algorithm="HS256")
    r = client.get("/api/noxdock/login", params={"token": t}, headers={"X-Forwarded-Host": "clr.koodh.com"}, follow_redirects=False)
    c = [v for v in r.headers.get_list("set-cookie") if v.startswith("koodh_staff=")]
    assert len(c) == 1 and "Domain=.koodh.com" in c[0] and "Secure" in c[0]
    assert not [v for v in staff("net-admin@example.test")[0].headers.get_list("set-cookie") if v.startswith("koodh_staff=")]


def test_noxdock_finds_only_staff_accounts_with_the_same_address(client, db, tokens, staff):
    r = _from_noxdock(client, {"full": True, "staff": [], "lookup": ["NET-admin@example.test", "admin-a@example.test", "nobody@example.test", 3]})
    assert r.json()["found"] == ["net-admin@example.test"]
    # taken away in Noxdock: the session made there ends as well
    _link(db, "admin-a@example.test")
    _, tok = staff("admin-a@example.test")
    assert client.get("/api/auth/me", headers=auth(tok, SITE_A)).status_code == 200
    _from_noxdock(client, {"full": True, "staff": []})
    assert client.get("/api/auth/me", headers=auth(tok, SITE_A)).status_code == 401
