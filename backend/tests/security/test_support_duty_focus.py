"""Koodh Support: leaving Clara leaves the queue unless on duty; focus lets support through."""
import asyncio
from datetime import datetime, timedelta, timezone

from services import inbox, team_calls
from services.support_queue import sign_out_on_logout


def _staff(db, uid, **q):
    asyncio.run(db.users.update_one({"id": uid}, {"$set": {"is_support_staff": True, "support_queue": {
        "signed_in": True, "email": True, "in_app": True, "signed_in_at": "2026-12-08T08:00:00+00:00", **q}}}))


def _queue(db, uid):
    return asyncio.run(db.users.find_one({"id": uid}))["support_queue"]


def test_logout_leaves_the_queue(client, db):
    _staff(db, "net-admin")
    asyncio.run(sign_out_on_logout("net-admin"))
    assert _queue(db, "net-admin")["signed_in"] is False


def test_on_duty_stays_in_the_queue(client, db):
    _staff(db, "net-admin", on_duty=True)
    asyncio.run(sign_out_on_logout("net-admin"))
    assert _queue(db, "net-admin")["signed_in"] is True


def test_still_signed_in_elsewhere_stays(client, db):
    _staff(db, "net-admin")
    asyncio.run(db.sessions.insert_one({"id": "s2", "user_id": "net-admin", "active": True}))
    asyncio.run(sign_out_on_logout("net-admin"))
    assert _queue(db, "net-admin")["signed_in"] is True


def _focus(db, uid):
    soon = (datetime.now(timezone.utc) + timedelta(minutes=2)).isoformat()
    asyncio.run(db.user_presence.update_one({"user_id": uid}, {"$set": {
        "online_until": soon, "status": "focus", "focus": {"allow_people": [], "allow_kinds": [], "until": None}}}, upsert=True))


def test_focus_lets_support_through_for_staff_only(client, db):
    _staff(db, "net-admin")
    _staff(db, "admin-a")
    _focus(db, "net-admin")
    assert asyncio.run(inbox.receives_live("net-admin", "ticket")) is True
    assert asyncio.run(inbox.receives_live("net-admin", "social")) is False
    assert asyncio.run(inbox.receives_live("net-admin", "mention", actor_id="admin-a")) is True
    assert asyncio.run(team_calls.availability_detail("net-admin", "admin-a"))["callable"] is True
    assert asyncio.run(team_calls.availability_detail("net-admin", "editor-a"))["callable"] is False
    # Not staff: focus stays as chosen.
    _focus(db, "member-b")
    assert asyncio.run(inbox.receives_live("member-b", "ticket")) is False
    # Do not disturb isn't overridden.
    asyncio.run(db.user_presence.update_one({"user_id": "net-admin"}, {"$set": {"status": "dnd"}}))
    assert asyncio.run(inbox.receives_live("net-admin", "ticket")) is False
