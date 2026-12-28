"""Microsoft 365 per organisation: each site its own app, each person their own sign-in."""
import asyncio

from helpers import SITE_A, SITE_B, auth
from services.security.encryption import encrypt
from services import graph_mail


def _site_app(db, site, by="admin-a"):
    asyncio.run(db.notification_config.insert_one({"type": "graph_app", "main_site_id": site, "client_id": f"cid-{site}",
                                                    "client_secret": encrypt("s"), "tenant": "t", "created_by": by}))


def test_anyone_on_the_site_sets_it_up_once(client, tokens, db):
    h = auth(tokens["member_b"], SITE_B)
    st = client.get("/api/notifications/my-graph/status", headers=h).json()
    assert st["app_ready"] is False and st["can_manage_app"] is True and st["site"]["name"] == "Site B"
    assert client.put("/api/notifications/my-graph/app", json={"client_id": "c", "client_secret": "s", "tenant": "t"}, headers=h).status_code == 200
    app = asyncio.run(db.notification_config.find_one({"type": "graph_app", "main_site_id": SITE_B}))
    assert app["client_id"] == "c" and app["created_by"] == "member-b"
    # The Clara-wide app is untouched.
    assert asyncio.run(graph_mail.app_credentials()) == {}


def test_once_set_up_others_just_sign_in(client, tokens, db):
    _site_app(db, SITE_A, by="admin-a")
    h = auth(tokens["editor_a"], SITE_A)
    st = client.get("/api/notifications/my-graph/status", headers=h).json()
    assert st["app_ready"] and st["can_manage_app"] is False and st["app_set_up_by"] == "Admin A"
    assert client.put("/api/notifications/my-graph/app", json={"client_id": "x", "client_secret": "y"}, headers=h).status_code == 403
    url = client.get("/api/notifications/my-graph/connect-url", headers=h).json()["url"]
    assert "client_id=cid-site-a" in url
    state = asyncio.run(db.notification_config.find_one({"type": "graph_state"}))
    assert state["personal"] and state["main_site_id"] == SITE_A and state["user_id"] == "editor-a"


def test_callback_saves_a_personal_connection(client, tokens, db, monkeypatch):
    _site_app(db, SITE_A)
    import routers.notifications as n

    async def fake_exchange(creds, code, redirect):
        assert creds["client_id"] == "cid-site-a"
        return {"type": "graph_mail", "active": True, "account": "ed@org.test", "refresh_token": encrypt("r"),
                "access_token": encrypt("a"), "expires_at": "2999-01-01T00:00:00+00:00"}
    monkeypatch.setattr(n, "exchange_code", fake_exchange)
    asyncio.run(db.notification_config.insert_one({"type": "graph_state", "state": "st1", "user_id": "editor-a",
                                                    "personal": True, "main_site_id": SITE_A}))
    assert client.get("/api/notifications/graph/callback?code=c&state=st1").status_code == 200
    mine = asyncio.run(db.notification_config.find_one({"type": "graph_user", "user_id": "editor-a"}))
    assert mine["account"] == "ed@org.test" and mine["main_site_id"] == SITE_A
    assert asyncio.run(db.notification_config.find_one({"type": "graph_mail"})) is None  # not Clara's mailbox
    st = client.get("/api/notifications/my-graph/status", headers=auth(tokens["editor_a"], SITE_A)).json()
    assert st["connected"] and st["account"] == "ed@org.test"


def test_mail_to_a_connected_person_goes_through_their_mailbox(client, db, monkeypatch):
    asyncio.run(db.notification_config.insert_one({"type": "graph_user", "user_id": "editor-a", "main_site_id": SITE_A,
                                                    "account": "ed@org.test", "refresh_token": encrypt("r"), "active": True}))
    sent = []

    async def fake_send(config, to, subject, html):
        sent.append((config.get("type"), to))
        return True
    monkeypatch.setattr(graph_mail, "send_via_graph", fake_send)
    from services.email_service import send_email_with_config
    cfg = asyncio.run(graph_mail.get_mail_config())
    assert cfg == {"provider": "personal_only"} and graph_mail.mail_ready(cfg)
    assert asyncio.run(send_email_with_config(cfg, "editor-a@example.test", "Hi", "<p>x</p>")) is True
    assert sent == [("graph_user", "editor-a@example.test")]
    # Nobody else has a mailbox set up: not sent.
    assert asyncio.run(send_email_with_config(cfg, "admin-a@example.test", "Hi", "<p>x</p>")) is False


def test_status_needs_a_site_you_can_open(client, tokens):
    assert client.get("/api/notifications/my-graph/status", headers=auth(tokens["editor_a"])).status_code == 200   # their only site
    assert client.get("/api/notifications/my-graph/status", headers=auth(tokens["editor_a"], SITE_B)).status_code == 403
