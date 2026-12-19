"""Sites page and site access: one rule (services/site_scope.py).

A network admin who is environment admin of Production sees and manages the
sites in Production, plus the sites where they are admin themselves, and
nothing else. A system admin sees everything.
"""
import asyncio

import pytest
from fastapi.testclient import TestClient

import server
from conftest import PEOPLE, _session, _user
from helpers import SITE_A, SITE_B, SITE_C, auth
from services.auth import create_token


def _ids(r):
    assert r.status_code == 200, r.text
    return {s["id"] for s in r.json()}


def _token_for(db, person):
    asyncio.run(db.users.insert_one(dict(person)))
    sessions = []
    sid = _session(sessions, person["id"])
    asyncio.run(db.sessions.insert_many(sessions))
    return create_token(person["id"], session_id=sid)[0]


def test_env_admin_sees_own_environment(client, tokens):
    assert _ids(client.get("/api/main-sites", headers=auth(tokens["network_admin"]))) == {SITE_A, SITE_B}


def test_env_admin_also_sees_sites_where_they_are_admin(client, tokens, db):
    asyncio.run(db.main_site_users.insert_one({"user_id": "net-admin", "main_site_id": SITE_C, "role": "admin"}))
    assert SITE_C in _ids(client.get("/api/main-sites", headers=auth(tokens["network_admin"])))


def test_env_admin_without_role_cannot_open_other_environment(client, tokens):
    h = auth(tokens["network_admin"])
    assert client.get(f"/api/main-sites/{SITE_C}", headers=h).status_code == 403
    assert client.put(f"/api/main-sites/{SITE_C}", json={"name": "x"}, headers=h).status_code == 403
    assert client.get(f"/api/main-sites/{SITE_C}/users", headers=h).status_code == 403
    assert client.delete(f"/api/main-sites/{SITE_C}", headers=h).status_code == 403
    # The X-Main-Site-ID header is refused too.
    assert client.get("/api/auth/me", headers=auth(tokens["network_admin"], SITE_C)).status_code == 403


def test_env_admin_can_open_own_environment(client, tokens):
    h = auth(tokens["network_admin"])
    assert client.get(f"/api/main-sites/{SITE_A}", headers=h).status_code == 200
    assert client.get(f"/api/main-sites/{SITE_A}/sites", headers=h).status_code == 200


def test_system_admin_sees_everything(client, db):
    token = _token_for(db, _user("sys-admin", role="admin", is_network_admin=True, is_system_admin=True))
    assert _ids(client.get("/api/main-sites", headers=auth(token))) == {SITE_A, SITE_B, SITE_C}
    assert client.get(f"/api/main-sites/{SITE_C}", headers=auth(token)).status_code == 200


def test_site_admin_cannot_manage_other_site(client, tokens):
    h = auth(tokens["admin_a"])
    assert client.put(f"/api/main-sites/{SITE_B}", json={"name": "x"}, headers=h).status_code == 403
    assert client.get(f"/api/main-sites/{SITE_B}", headers=h).status_code == 403


def test_member_cannot_change_logo(client, tokens):
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 20
    r = client.post(f"/api/main-sites/{SITE_B}/logo", headers=auth(tokens["admin_a"]),
                    files={"file": ("x.png", png, "image/png")})
    assert r.status_code == 403


def test_svg_logo_refused(client, tokens):
    svg = b'<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'
    r = client.post(f"/api/main-sites/{SITE_A}/logo", headers=auth(tokens["admin_a"]),
                    files={"file": ("x.svg", svg, "image/svg+xml")})
    assert r.status_code == 400


@pytest.mark.parametrize("method,path", [
    ("post", "/api/main-sites/maintenance/clean-broken-logos"),
    ("get", "/api/main-sites/debug/all-user-access"),
    ("get", "/api/main-sites/debug/api-endpoints"),
])
def test_network_wide_tools_need_system_admin(client, tokens, method, path):
    for who in ("network_admin", "admin_a", "member_b"):
        r = getattr(client, method)(path, headers=auth(tokens[who]))
        assert r.status_code == 403, (who, r.status_code)


def test_env_admin_cannot_move_site_out_of_scope(client, tokens):
    r = client.put(f"/api/main-sites/{SITE_A}", json={"environment_id": "env-other"}, headers=auth(tokens["network_admin"]))
    assert r.status_code == 403


def test_env_admin_cannot_create_site_in_other_environment(client, tokens):
    r = client.post("/api/main-sites", headers=auth(tokens["network_admin"]),
                    json={"name": "New", "slug": "new-site", "environment_id": "env-other", "subscription": "content"})
    assert r.status_code == 403



def test_new_site_must_be_a_clara_subscription(client, tokens):
    h = auth(tokens["network_admin"])
    r = client.post("/api/main-sites", headers=h, json={"name": "Server", "slug": "sub-none", "site_type": "server"})
    assert r.status_code == 400 and "Clara subscription" in r.json()["detail"]
    r = client.post("/api/main-sites", headers=h, json={"name": "Radio X", "slug": "sub-radio", "subscription": "radio",
                                                         "site_type": "server", "enabled_features": ["xml_imports"]})
    assert r.status_code == 200, r.text
    site = r.json()
    assert site["site_type"] == "radio" and site["subscription"] == "radio"
    assert "shows" in site["enabled_features"] and "xml_imports" not in site["enabled_features"]
    r = client.post("/api/main-sites", headers=h, json={"name": "Net", "slug": "sub-monitor", "subscription": "monitor"})
    assert r.status_code == 200 and r.json()["site_type"] == "technical" and "zerotier" in r.json()["enabled_features"]
    r = client.post("/api/main-sites", headers=h, json={"name": "Web", "slug": "sub-content", "subscription": "content"})
    assert r.status_code == 200 and r.json()["site_type"] == "external_host" and "content_library" in r.json()["enabled_features"]
