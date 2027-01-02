"""Every customer shares one team (registration is bootstrap-only and invites
copy the inviter's team), so a team_id match is never a tenant boundary.
These tests cover the routes where that used to be the only check."""
import asyncio

from helpers import SITE_A, SITE_B, auth


def _shared_team(db):
    asyncio.run(db.users.update_many({}, {"$set": {"team_id": "team-1"}}))
    # admin-a was invited as admin, so the account-wide role is admin too
    asyncio.run(db.users.update_one({"id": "admin-a"}, {"$set": {"role": "admin"}}))
    asyncio.run(db.users.insert_one({"id": "new-b", "email": "new-b@example.test", "name": "New B", "role": "editor",
                                     "team_id": "team-1", "temp_password": "TEMP-PW", "created_at": "2026-01-01"}))
    asyncio.run(db.main_site_users.insert_one({"user_id": "new-b", "main_site_id": SITE_B, "role": "editor"}))


def test_site_admin_without_site_header_cannot_manage_other_customers_people(client, db, tokens):
    _shared_team(db)
    h = auth(tokens["admin_a"])
    assert client.get("/api/users/invite/new-b/password", headers=h).status_code == 404
    assert client.put("/api/users/member-b/role", json={"role": "admin"}, headers=h).status_code == 404
    assert client.put("/api/users/new-b/password", json={"password": "Nieuw-wachtwoord-1"}, headers=h).status_code == 404
    assert client.put("/api/users/new-b", json={"email": "attacker@example.test"}, headers=h).status_code == 404
    ids = [u["id"] for u in client.get("/api/users", headers=h).json()]
    assert "member-b" not in ids and "new-b" not in ids and "admin-a" in ids


def test_site_admin_cannot_manage_a_network_admin_on_their_site(client, db, tokens):
    _shared_team(db)
    asyncio.run(db.main_site_users.insert_one({"user_id": "net-admin", "main_site_id": SITE_A, "role": "admin"}))
    r = client.put("/api/users/net-admin", json={"name": "x"}, headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 404


def test_form_pages_of_another_customer_stay_closed(client, db, tokens):
    _shared_team(db)
    asyncio.run(db.sites.insert_one({"id": "form-b", "slug": "contact", "name": "Contact", "team_id": "team-1",
                                     "main_site_id": SITE_B}))
    asyncio.run(db.site_submissions.insert_one({"id": "s1", "site_id": "form-b", "data": {"email": "x@example.test"}}))
    for token in ("admin_a", "editor_a"):
        h = auth(tokens[token])
        assert client.get("/api/sites/form-b/submissions", headers=h).status_code == 404
        assert client.get("/api/sites/form-b", headers=h).status_code == 404
        assert "form-b" not in str(client.get("/api/sites", headers=h).json())
    assert client.delete("/api/sites/form-b", headers=auth(tokens["admin_a"])).status_code == 404
    assert asyncio.run(db.sites.find_one({"id": "form-b"})) is not None
    # The people of site B still reach it
    assert client.get("/api/sites/form-b/submissions", headers=auth(tokens["member_b"])).status_code == 200


def test_site_admin_cannot_point_wordpress_at_internal_addresses(client, db, tokens):
    r = client.post("/api/wordpress/sites", headers=auth(tokens["admin_a"], SITE_A),
                    json={"name": "x", "wp_base_url": "http://127.0.0.1:27017", "username": "u", "app_password": "p"})
    assert r.status_code in (400, 403), r.text
    assert asyncio.run(db.wordpress_sites.count_documents({})) == 0


def test_xml_imports_and_agent_keys_stay_on_their_site(client, db, tokens):
    asyncio.run(db.xml_imports.insert_one({"id": "imp-b", "main_site_id": SITE_B, "file_name": "b.xml",
                                           "xml_path": "x", "upload_date": "2026-01-01"}))
    asyncio.run(db.xml_api_keys.insert_one({"id": "key-b", "main_site_id": SITE_B, "key_hash": "h", "active": True}))
    h = auth(tokens["admin_a"])
    # without a site header the site-access middleware fills in the user's own site: never site B's imports
    r = client.get("/api/xml-imports", headers=h)
    assert r.status_code in (200, 403)
    assert "imp-b" not in r.text
    assert client.get("/api/xml-imports", params={"main_site_id": SITE_B}, headers=h).status_code == 403
    for path in ("/api/xml-imports/imp-b", "/api/xml-imports/imp-b/preview"):
        assert client.get(path, headers=h).status_code == 404
    assert client.delete("/api/xml-imports/imp-b", headers=h).status_code == 404
    assert client.post("/api/xml-imports/api-keys", json={"name": "x", "main_site_id": SITE_B}, headers=h).status_code == 403
    assert client.get("/api/xml-imports/api-keys", params={"main_site_id": SITE_B}, headers=h).status_code == 403
    assert client.delete("/api/xml-imports/api-keys/key-b", headers=h).status_code in (403, 404)
    assert asyncio.run(db.xml_api_keys.find_one({"id": "key-b"}))["active"] is True
    # The people of site B still work with them
    hb = auth(tokens["member_b"], SITE_B)
    assert client.get("/api/xml-imports", headers=hb).json()["total"] == 1
    assert client.get("/api/xml-imports/imp-b", headers=hb).status_code == 200
    # making an agent key is for admins of that site only (main: can_open_site(..., need_admin=True)); an editor is refused
    assert client.post("/api/xml-imports/api-keys", json={"name": "x", "main_site_id": SITE_B}, headers=hb).status_code == 403


def test_task_boards_of_another_site_stay_closed(client, db, tokens):
    asyncio.run(db.task_boards.insert_one({"id": "board-b", "main_site_id": SITE_B, "name": "B"}))
    asyncio.run(db.task_columns.insert_one({"id": "col-b", "board_id": "board-b", "main_site_id": SITE_B, "name": "To Do"}))
    asyncio.run(db.tasks.insert_one({"id": "task-b", "board_id": "board-b", "column_id": "col-b", "main_site_id": SITE_B,
                                     "title": "B secret", "comments": [], "attachments": []}))
    asyncio.run(db.task_boards.insert_one({"id": "board-a", "main_site_id": SITE_A, "name": "A"}))
    h = auth(tokens["admin_a"], SITE_A)
    assert client.delete("/api/task-boards/boards/board-b", headers=h).status_code == 404
    assert client.delete("/api/task-boards/boards/board-b/columns/col-b", headers=h).status_code == 404
    r = client.put("/api/task-boards/boards/board-a/tasks/task-b", json={}, headers=h)
    assert "B secret" not in r.text
    assert client.post("/api/task-boards/boards/board-b/tasks/task-b/comments", json={"text": "x"}, headers=h).status_code == 404
    assert asyncio.run(db.tasks.count_documents({"board_id": "board-b"})) == 1
    assert asyncio.run(db.task_columns.count_documents({"board_id": "board-b"})) == 1
    hb = auth(tokens["member_b"], SITE_B)
    assert client.put("/api/task-boards/boards/board-b/tasks/task-b", json={"title": "ok"}, headers=hb).json()["title"] == "ok"


def test_site_cli_access_does_not_reach_platform_settings(client, db, tokens):
    asyncio.run(db.cli_access.insert_one({"id": "c1", "user_id": "admin-a", "main_site_id": SITE_A, "status": "approved"}))
    h = auth(tokens["admin_a"], SITE_A)
    r = client.post("/api/cli/execute", json={"command": "/zt-guard disable", "main_site_id": SITE_A}, headers=h)
    assert r.json()["type"] == "error" and "network admins" in r.json()["output"]
    r = client.post("/api/cli/execute", json={"command": "/users search example", "main_site_id": SITE_A}, headers=h)
    assert "member-b" not in r.json()["output"].lower() and "admin a" in r.json()["output"].lower()
