"""Statuses others see: idle (grey) after inactivity, in a call (yellow, with whom)."""
import asyncio
from datetime import datetime, timedelta, timezone

from helpers import SITE_A, auth
from services import team_calls


def _online(db, uid):
    soon = (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat()
    asyncio.run(db.user_presence.update_one({"user_id": uid}, {"$set": {"online_until": soon, "status": "online"}}, upsert=True))


def test_idle_and_back(client, tokens, db):
    _online(db, "editor-a")
    h = auth(tokens["editor_a"], SITE_A)
    r = client.put("/api/inbox/activity", json={"idle": True}, headers=h)
    assert r.status_code == 200 and r.json()["idle_since"]
    first = r.json()["idle_since"]
    assert client.put("/api/inbox/activity", json={"idle": True}, headers=h).json()["idle_since"] == first
    d = asyncio.run(team_calls.availability_detail("editor-a"))
    assert d["status"] == "idle" and d["callable"] is True
    assert client.put("/api/inbox/activity", json={"idle": False}, headers=h).json()["idle_since"] is None
    assert asyncio.run(team_calls.availability_detail("editor-a"))["status"] == "online"


def test_in_a_call_with_someone(client, tokens, db):
    _online(db, "editor-a")
    asyncio.run(db.team_calls.insert_one({"id": "c1", "status": "active", "joined": ["editor-a", "admin-a"],
                                          "participants": ["editor-a", "admin-a"], "started_at": "2026-12-08T10:00:00+00:00"}))
    d = asyncio.run(team_calls.availability_detail("editor-a"))
    assert d["status"] == "in_call" and d["with"] == ["Admin A"] and d["callable"] is False
    me = client.get("/api/inbox/status", headers=auth(tokens["editor_a"], SITE_A)).json()
    assert me["in_call"]["with"] == ["Admin A"]
