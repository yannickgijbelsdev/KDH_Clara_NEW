"""Koodh Support Staff hear about site backups and critical sign-in attempts."""
import asyncio

from services import staff_alerts
from services.security.brute_force import record_failure


def _staff(db):
    asyncio.run(db.users.update_one({"id": "net-admin"}, {"$set": {
        "is_support_staff": True, "support_queue": {"signed_in": True, "email": True, "in_app": True}}}))


def _notes(db, kind):
    return asyncio.run(db.notifications.find({"user_id": "net-admin", "kind": kind}).to_list(50))


def test_backups_notify_staff(client, db):
    _staff(db)
    asyncio.run(staff_alerts.backup_finished({"main_site_name": "Site A", "status": "completed", "document_count": 3, "size_bytes": 2048}, "Ann"))
    asyncio.run(staff_alerts.daily_backups_finished([{"site": "Site A", "status": "completed"}, {"site": "Site B", "status": "failed"}]))
    titles = [n["title"] for n in _notes(db, "backup")]
    assert "Backup of Site A done" in titles
    assert "Daily backups: 1 of 2 sites failed" in titles


def test_locked_accounts_notify_staff_without_flooding(client, db):
    _staff(db)
    for _ in range(9):
        asyncio.run(record_failure("email:editor-a@example.test", "203.0.113.9", "invalid_credentials"))
    notes = _notes(db, "security")
    assert len(notes) == 2  # at 5 and at 8 failures
    assert "Editor A" in notes[0]["title"] and "203.0.113.9" in notes[0]["message"]


def test_wrong_2fa_after_right_password_is_flagged(client, db):
    _staff(db)
    for _ in range(5):
        asyncio.run(record_failure("email:admin-a@example.test", "198.51.100.1", "invalid_2fa"))
    notes = _notes(db, "security")
    assert len(notes) == 1 and "password was right" in notes[0]["title"] and notes[0]["severity"] == "error"


def test_repeated_scans_alert_once(client, db):
    _staff(db)
    for n in (11, 14, 20):
        asyncio.run(staff_alerts.suspicious_activity(f"{n} failed sign-ins", key="stuffing:x:y"))
    assert len(_notes(db, "security")) == 1
