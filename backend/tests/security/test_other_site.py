"""Somebody of site A reaches nothing of site B: not by leaving the site header out, not with an ID, not with a key."""
import asyncio

import pytest

from helpers import SITE_A, SITE_B, auth

ITEMS = {"content_items": "/api/content/{}", "studios": "/api/shows/studios/{}", "shows": "/api/shows/{}/members",
         "media_folders": "/api/media/folders/{}", "xml_imports": "/api/xml-imports/{}", "sites": "/api/sites/{}"}


@pytest.fixture
def two_sites(db):
    async def fill():
        for name in ITEMS:
            await db[name].insert_many([
                {"id": f"{name}-{s[-1]}", "name": f"of {s}", "title": f"of {s}", "main_site_id": s, "members": ["net-admin"], "type": "article", "status": "draft", "created_by": "admin-a",
                 "created_at": "2026-12-28T10:00:00+00:00", "updated_at": "2026-12-28T10:00:00+00:00"} for s in (SITE_A, SITE_B)])
        await db.server_racks.insert_one({"id": "r1", "name": "Rack 1"})
    asyncio.run(fill())


@pytest.mark.parametrize("name", ITEMS)
@pytest.mark.parametrize("header", [{}, {"X-Main-Site-ID": SITE_A}])
def test_an_id_of_another_site_is_not_found(client, tokens, two_sites, name, header):
    h = {**auth(tokens["admin_a"]), **header}
    url = ITEMS[name].format(f"{name}-{SITE_B[-1]}")
    for method in ("GET", "DELETE", "PUT"):
        assert client.request(method, url, headers=h, json={} if method == "PUT" else None).status_code in (403, 404)


def test_lists_without_the_header_show_your_own_site(client, tokens, two_sites, db):
    for url in ("/api/content", "/api/media/folders", "/api/xml-imports"):
        r = client.get(url, headers=auth(tokens["admin_a"]))
        assert r.status_code == 200 and f"of {SITE_A}" in r.text and f"of {SITE_B}" not in r.text, url
    # with several sites you have to say which one
    asyncio.run(db.main_site_users.insert_one({"user_id": "admin-a", "main_site_id": "site-extra", "role": "viewer"}))
    for url in ("/api/content", "/api/media/folders", "/api/media/folders/tree", "/api/bookings/rooms", "/api/qr-article-options", "/api/videos/schedule/overview", "/api/xml-imports"):
        assert client.get(url, headers=auth(tokens["admin_a"])).status_code == 400, url
    assert client.get("/api/chat/threads", headers=auth(tokens["admin_a"])).status_code == 200
    assert client.get("/api/auth/me", headers=auth(tokens["admin_a"])).status_code == 200


def test_the_site_in_the_address_is_checked_too(client, tokens, two_sites):
    assert client.get("/api/xml-imports", params={"main_site_id": SITE_B}, headers=auth(tokens["admin_a"])).status_code == 403
    r = client.post("/api/xml-imports/api-keys", json={"name": "x", "main_site_id": SITE_B}, headers=auth(tokens["admin_a"]))
    assert r.status_code == 403


def test_scan_of_all_sites_is_for_network_admins(client, tokens, two_sites):
    assert client.get("/api/clara-test/rack-scan", headers=auth(tokens["admin_a"])).status_code == 403
    assert client.get("/api/clara-test/rack-scan", headers=auth(tokens["network_admin"])).status_code == 200


def test_a_show_does_not_give_away_the_address_of_somebody_else(client, tokens, two_sites, db):
    asyncio.run(db.shows.update_one({"id": f"shows-{SITE_A[-1]}"}, {"$set": {"members": []}}))
    r = client.put(f"/api/shows/shows-{SITE_A[-1]}/members", json={"member_ids": ["net-admin", "editor-a"]}, headers={**auth(tokens["admin_a"]), "X-Main-Site-ID": SITE_A})
    assert [u["id"] for u in r.json()] == ["editor-a"]
