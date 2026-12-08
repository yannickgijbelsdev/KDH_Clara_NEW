"""Koodh Support queue: sign-in time, online colleagues, tickets and putting a ticket on someone's name."""
import asyncio
from datetime import datetime, timedelta, timezone

from helpers import SITE_A, auth


def _staff(db, uid, **queue):
    asyncio.run(db.users.update_one({"id": uid}, {"$set": {"is_support_staff": True, **({"support_queue": queue} if queue else {})}}))


def _ticket(db, tid, status="open"):
    asyncio.run(db.support_tickets.insert_one({
        "id": tid, "subject": f"Ticket {tid}", "status": status, "user_id": "editor-a", "user_name": "Editor A",
        "site_name": "Site A", "has_unread_admin": True, "messages": [], "diagnostics": {"trail": ["x"]},
        "created_at": "2026-12-08T10:00:00+00:00", "updated_at": "2026-12-08T10:00:00+00:00"}))


def test_queue_shows_time_online_colleagues_and_tickets(client, tokens, db):
    _staff(db, "net-admin")
    _staff(db, "admin-a", signed_in=True, email=True, in_app=True, signed_in_at="2026-12-08T08:00:00+00:00")
    _staff(db, "member-b", signed_in=True, email=True, in_app=True)
    soon = (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat()
    asyncio.run(db.user_presence.insert_one({"user_id": "admin-a", "online_until": soon, "status": "online"}))
    _ticket(db, "t1")
    _ticket(db, "t2", status="closed")
    asyncio.run(db.support_tickets.update_one({"id": "t2"}, {"$set": {"has_unread_admin": False}}))

    r = client.get("/api/support-staff/me", headers=auth(tokens["network_admin"], SITE_A))
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["queue"]["signed_in"] and d["queue"]["signed_in_at"]  # started counting now
    assert [t["id"] for t in d["tickets"]] == ["t1"]
    assert "diagnostics" not in d["tickets"][0] and "messages" not in d["tickets"][0]
    people = {c["id"]: c for c in d["colleagues"]}
    assert people["admin-a"]["online"] and people["admin-a"]["signed_in_at"] == "2026-12-08T08:00:00+00:00"
    assert not people["member-b"]["online"]

    # Signing out stops the clock; signing in starts it again.
    h = auth(tokens["network_admin"], SITE_A)
    assert client.put("/api/support-staff/me", json={"signed_in": False}, headers=h).json()["queue"]["signed_in_at"] is None
    assert client.put("/api/support-staff/me", json={"signed_in": True}, headers=h).json()["queue"]["signed_in_at"]


def test_tickets_can_be_put_on_a_colleagues_name(client, tokens, db):
    _staff(db, "net-admin")
    _staff(db, "admin-a")
    _ticket(db, "t1")
    h = auth(tokens["network_admin"], SITE_A)
    r = client.put("/api/support-tickets/t1/assign", json={"user_id": "admin-a"}, headers=h)
    assert r.status_code == 200, r.text
    t = asyncio.run(db.support_tickets.find_one({"id": "t1"}))
    assert t["assigned_to"] == "admin-a" and t["assigned_to_name"] == "Admin A"

    # Colleagues can pass it on among each other, or back to nobody.
    h2 = auth(tokens["admin_a"], SITE_A)
    assert client.put("/api/support-tickets/t1/assign", json={"user_id": "net-admin"}, headers=h2).status_code == 200
    assert client.put("/api/support-tickets/t1/assign", json={"user_id": None}, headers=h2).json()["assigned_to"] is None

    # Only to Koodh Support colleagues, and only by them.
    assert client.put("/api/support-tickets/t1/assign", json={"user_id": "editor-a"}, headers=h).status_code == 400
    assert client.put("/api/support-tickets/t1/assign", json={"user_id": "net-admin"},
                      headers=auth(tokens["editor_a"], SITE_A)).status_code == 403


def test_support_staff_land_in_the_queue_when_they_sign_in(client, db):
    from services.support_queue import sign_in_on_login
    asyncio.run(db.users.update_one({"id": "net-admin"}, {"$set": {
        "is_support_staff": True, "support_queue": {"signed_in": False, "email": True, "in_app": True}}}))
    asyncio.run(sign_in_on_login("net-admin"))
    q = asyncio.run(db.users.find_one({"id": "net-admin"}))["support_queue"]
    assert q["signed_in"] and q["signed_in_at"] and q["email"]
    # Already in the queue: the running time is kept.
    asyncio.run(sign_in_on_login("net-admin"))
    assert asyncio.run(db.users.find_one({"id": "net-admin"}))["support_queue"]["signed_in_at"] == q["signed_in_at"]
    # Others are left alone.
    asyncio.run(sign_in_on_login("editor-a"))
    assert "support_queue" not in asyncio.run(db.users.find_one({"id": "editor-a"}))


def test_dev_mode_is_set_per_network_admin(client, tokens, db):
    h = auth(tokens["network_admin"], SITE_A)
    assert client.put("/api/support-staff/members/net-admin/dev-mode", json={"enabled": True}, headers=h).status_code == 200
    assert client.get("/api/auth/me", headers=h).json()["dev_mode_access"] is True
    assert client.put("/api/support-staff/members/editor-a/dev-mode", json={"enabled": True}, headers=h).status_code == 400
    assert client.put("/api/support-staff/members/net-admin/dev-mode", json={"enabled": True},
                      headers=auth(tokens["editor_a"], SITE_A)).status_code == 403


def test_taking_a_ticket_puts_it_in_progress_and_wrap_up_closes_mine(client, tokens, db):
    _staff(db, "net-admin")
    _staff(db, "admin-a")
    asyncio.run(db.users.update_one({"id": "admin-a"}, {"$set": {"is_network_admin": True}}))
    _ticket(db, "t1")
    _ticket(db, "t2")
    h = auth(tokens["network_admin"], SITE_A)
    client.put("/api/support-tickets/t1/assign", json={"user_id": "net-admin"}, headers=h)
    client.put("/api/support-tickets/t2/assign", json={"user_id": "admin-a"}, headers=h)
    assert asyncio.run(db.support_tickets.find_one({"id": "t1"}))["status"] == "searching"
    assert client.get("/api/support-staff/me", headers=h).json()["stats"]["mine"] == 1

    r = client.post("/api/support-tickets/wrap-up", json={"items": [{"id": "t1", "status": "solved"}, {"id": "t2", "status": "closed"}],
                                                         "message": "Fixed, thanks!"}, headers=h)
    assert r.json()["done"] == ["t1"] and r.json()["skipped"][0]["id"] == "t2"  # t2 isn't mine
    t1 = asyncio.run(db.support_tickets.find_one({"id": "t1"}))
    assert t1["status"] == "solved" and any(m.get("text") == "Fixed, thanks!" for m in t1["messages"])
    assert client.get("/api/support-staff/me", headers=h).json()["stats"]["mine"] == 0
    assert client.post("/api/support-tickets/wrap-up", json={"items": []}, headers=auth(tokens["editor_a"], SITE_A)).status_code == 403
