"""Presenters get one notice when their show starts soon with an empty rundown."""
import asyncio
from datetime import datetime, timedelta

from services import inbox
from services.timezone_utils import BRUSSELS_TZ


def _show(db, sid, start, **extra):
    asyncio.run(db.shows.insert_one({
        "id": sid, "title": f"Show {sid}", "date": start.strftime("%Y-%m-%d"),
        "start_time": start.strftime("%H:%M"), "end_time": "23:59", "status": "draft",
        "presenter_ids": ["admin-a"], "editor_id": "editor-a", "main_site_id": "site-a", **extra}))


def _notes(db, user="admin-a"):
    return asyncio.run(db.notifications.find({"user_id": user}, {"_id": 0}).to_list(50))


def test_empty_rundown_notifies_presenters_once(client, db):
    now = datetime.now(BRUSSELS_TZ).replace(second=0, microsecond=0)
    _show(db, "s1", now + timedelta(minutes=20))
    assert asyncio.run(inbox.remind_empty_rundowns()) == 1
    notes = _notes(db)
    assert len(notes) == 1 and "starts in" in notes[0]["title"] and "rundown is still empty" in notes[0]["message"]
    assert notes[0]["link"].endswith("/shows/s1")
    # Not twice.
    assert asyncio.run(inbox.remind_empty_rundowns()) == 0


def test_no_notice_when_rundown_has_items(client, db):
    now = datetime.now(BRUSSELS_TZ)
    _show(db, "s2", now + timedelta(minutes=10))
    asyncio.run(db.rundown_items.insert_one({"id": "r1", "show_id": "s2", "title": "Intro"}))
    assert asyncio.run(inbox.remind_empty_rundowns()) == 0


def test_no_notice_for_later_or_cancelled_shows(client, db):
    now = datetime.now(BRUSSELS_TZ)
    _show(db, "s3", now + timedelta(hours=3))
    _show(db, "s4", now + timedelta(minutes=10), status="cancelled")
    assert asyncio.run(inbox.remind_empty_rundowns()) == 0


def test_falls_back_to_editor_without_presenters(client, db):
    now = datetime.now(BRUSSELS_TZ)
    _show(db, "s5", now + timedelta(minutes=5), presenter_ids=[])
    assert asyncio.run(inbox.remind_empty_rundowns()) == 1
    assert len(_notes(db, "editor-a")) == 1
