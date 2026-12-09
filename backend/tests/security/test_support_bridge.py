"""Koodh Support for Clara Campaigns: tickets from the Campaigns server, kept per person, behind a shared key."""
import asyncio

import pytest

from helpers import SITE_A, auth

KEY = "test-bridge-key-0123456789abcdef"
H = {"X-Bridge-Key": KEY}
ANN = {"id": "u-ann", "email": "ann@example.com", "name": "Ann"}
BOB = {"id": "u-bob", "email": "bob@example.com", "name": "Bob"}


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setenv("CAMPAIGNS_SUPPORT_KEY", KEY)


def _new(client, user=ANN, **kw):
    body = {"user": user, "subject": "Newsletter not sending", "description": "It stays on sending.", "workspace": "Koodh", **kw}
    r = client.post("/api/support-bridge/tickets", json=body, headers=H)
    assert r.status_code == 200, r.text
    return r.json()


def test_bridge_is_off_without_a_key_and_refuses_a_wrong_one(client, monkeypatch):
    body = {"user": ANN, "subject": "Help", "description": "Please"}
    assert client.post("/api/support-bridge/tickets", json=body, headers={"X-Bridge-Key": "nope"}).status_code == 401
    assert client.post("/api/support-bridge/tickets", json=body).status_code == 401
    monkeypatch.setenv("CAMPAIGNS_SUPPORT_KEY", "")
    assert client.post("/api/support-bridge/tickets", json=body, headers={"X-Bridge-Key": ""}).status_code == 503


def test_ticket_lands_in_the_koodh_support_queue(client, tokens, db):
    t = _new(client)
    stored = asyncio.run(db.support_tickets.find_one({"id": t["id"]}))
    assert stored["user_id"] == "campaigns:u-ann" and stored["site_name"] == "Clara Campaigns · Koodh"
    assert stored["has_unread_admin"] and stored["status"] == "open"
    # Staff see it with Clara's own tickets.
    r = client.get("/api/support-tickets", headers=auth(tokens["network_admin"], SITE_A))
    assert t["id"] in [x["id"] for x in r.json()["tickets"]]


def test_people_only_see_and_answer_their_own_tickets(client):
    t = _new(client)
    assert client.get(f"/api/support-bridge/tickets/{t['id']}?user=u-bob", headers=H).status_code == 404
    r = client.post(f"/api/support-bridge/tickets/{t['id']}/messages", json={"user": BOB, "text": "hi"}, headers=H)
    assert r.status_code == 404
    assert client.get("/api/support-bridge/tickets?user=u-bob", headers=H).json()["tickets"] == []
    assert len(client.get("/api/support-bridge/tickets?user=u-ann", headers=H).json()["tickets"]) == 1


def test_staff_reply_reaches_the_person_and_internal_notes_stay_hidden(client, tokens, db):
    t = _new(client)
    h = auth(tokens["network_admin"], SITE_A)
    assert client.post(f"/api/support-tickets/{t['id']}/messages", json={"text": "Fixed it, try again."}, headers=h).status_code == 200
    asyncio.run(db.support_tickets.update_one({"id": t["id"]}, {"$push": {"messages": {"id": "n1", "text": "internal note", "internal": True}}}))
    lst = client.get("/api/support-bridge/tickets?user=u-ann", headers=H).json()
    assert lst["unread"] == 1
    full = client.get(f"/api/support-bridge/tickets/{t['id']}?user=u-ann", headers=H).json()
    texts = [m["text"] for m in full["messages"]]
    assert "Fixed it, try again." in texts and "internal note" not in texts
    assert "diagnostics" not in full and all("sender_id" not in m for m in full["messages"])
    assert client.get("/api/support-bridge/tickets?user=u-ann", headers=H).json()["unread"] == 0


def test_reply_reopens_a_solved_ticket_but_not_a_closed_one(client, db):
    t = _new(client)
    asyncio.run(db.support_tickets.update_one({"id": t["id"]}, {"$set": {"status": "solved"}}))
    r = client.post(f"/api/support-bridge/tickets/{t['id']}/messages", json={"user": ANN, "text": "Still broken"}, headers=H)
    assert r.status_code == 200 and r.json()["status"] == "open"
    asyncio.run(db.support_tickets.update_one({"id": t["id"]}, {"$set": {"status": "closed"}}))
    r = client.post(f"/api/support-bridge/tickets/{t['id']}/messages", json={"user": ANN, "text": "Again"}, headers=H)
    assert r.status_code == 400


def test_sizes_are_capped(client):
    r = client.post("/api/support-bridge/tickets", json={"user": ANN, "subject": "x" * 300, "description": "y"}, headers=H)
    assert r.status_code == 422
