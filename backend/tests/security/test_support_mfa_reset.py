"""Koodh Support Staff can reset someone's 2FA; only they can, with a reason."""
import asyncio

from helpers import auth


def _staff(db, uid="admin-a"):
    asyncio.run(db.users.update_one({"id": uid}, {"$set": {"is_support_staff": True}}))


def _with_mfa(db, uid):
    asyncio.run(db.users.update_one({"id": uid}, {"$set": {
        "totp_enabled": True, "totp_secret": "SECRET", "backup_codes_hashed": ["x"], "totp_enabled_at": "2026-01-01"}}))
    asyncio.run(db.sessions.insert_one({"id": "s1", "user_id": uid, "active": True}))


def test_staff_finds_and_resets_mfa(client, tokens, db):
    _staff(db)
    _with_mfa(db, "editor-a")
    h = auth(tokens["admin_a"])
    found = client.get("/api/support-staff/users", params={"q": "editor"}, headers=h).json()["users"]
    me = next(u for u in found if u["id"] == "editor-a")
    assert me["mfa_enabled"] is True and "totp_secret" not in me

    r = client.post("/api/support-staff/users/editor-a/reset-mfa", json={"reason": "Lost phone (ticket 123)"}, headers=h)
    assert r.status_code == 200, r.text
    u = asyncio.run(db.users.find_one({"id": "editor-a"}))
    assert u["totp_enabled"] is False and "totp_secret" not in u and "backup_codes_hashed" not in u
    assert u["mfa_reset"]["reason"] == "Lost phone (ticket 123)"
    assert asyncio.run(db.sessions.find_one({"id": "s1"}))["active"] is False
    log = asyncio.run(db.audit_logs.find_one({"action": "2FA reset by Koodh Support"}))
    assert log and log["target_id"] == "editor-a"


def test_only_staff_and_not_yourself(client, tokens, db):
    _with_mfa(db, "editor-a")
    # Not support staff: refused.
    r = client.post("/api/support-staff/users/editor-a/reset-mfa", json={"reason": "please"}, headers=auth(tokens["editor_a"]))
    assert r.status_code == 403
    assert client.get("/api/support-staff/users", params={"q": "ed"}, headers=auth(tokens["editor_a"])).status_code == 403
    _staff(db)
    h = auth(tokens["admin_a"])
    assert client.post("/api/support-staff/users/admin-a/reset-mfa", json={"reason": "mine"}, headers=h).status_code == 400
    assert client.post("/api/support-staff/users/editor-a/reset-mfa", json={"reason": ""}, headers=h).status_code == 422
    # Another staff member: only a system admin may.
    _staff(db, "editor-a")
    assert client.post("/api/support-staff/users/editor-a/reset-mfa", json={"reason": "lost"}, headers=h).status_code == 403
