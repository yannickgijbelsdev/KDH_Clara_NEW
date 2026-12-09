"""Calls show up in the chat (missed / declined / answered + duration) and can be recorded."""
import asyncio
import io

from helpers import SITE_A, auth
from services import team_calls


def _setup(db, **call):
    asyncio.run(db.chat_threads.insert_one({"id": "th1", "type": "private", "member_ids": ["admin-a", "editor-a"],
                                            "main_site_id": SITE_A, "created_by": "admin-a",
                                            "created_at": "2026-12-08T10:00:00+00:00", "updated_at": "2026-12-08T10:00:00+00:00"}))
    doc = {"id": "c1", "main_site_id": SITE_A, "caller_id": "admin-a", "participants": ["admin-a", "editor-a"],
           "joined": ["admin-a"], "declined": [], "video": True, "status": "ringing", "thread_id": None,
           "created_at": "2026-12-08T10:00:00+00:00", "started_at": None, "ended_at": None, **call}
    asyncio.run(db.team_calls.insert_one(doc))
    return doc


def _call_msg(db):
    return asyncio.run(db.chat_messages.find_one({"kind": "call"}))


def test_missed_call_in_the_private_chat(client, db):
    call = _setup(db)
    asyncio.run(team_calls._end(call, "missed"))
    m = _call_msg(db)
    assert m["thread_id"] == "th1" and m["body"] == "Missed video call" and m["call"]["result"] == "missed"


def test_answered_call_shows_how_long(client, db):
    call = _setup(db, video=False, status="active", started_at="2026-12-08T10:00:05+00:00", joined=["admin-a", "editor-a"])
    asyncio.run(team_calls._end(call, "ended"))
    m = _call_msg(db)
    assert m["call"]["result"] == "answered" and m["body"].startswith("Audio call · ")
    assert m["call"]["duration_seconds"] is not None


def test_declined(client, db):
    call = _setup(db)
    asyncio.run(team_calls._end(call, "declined"))
    assert _call_msg(db)["body"] == "Declined video call"


def test_recording_is_private_to_the_call(client, tokens, db, monkeypatch):
    call = _setup(db, status="active", started_at="2026-12-08T10:00:05+00:00", joined=["admin-a", "editor-a"])
    store = {}
    import services.object_storage as obj

    def fake_upload(data, filename, content_type, folder="uploads"):
        store["p"] = (data, content_type)
        return {"storage_path": f"clara/{folder}/x.webm"}
    monkeypatch.setattr(obj, "upload_file", fake_upload)
    monkeypatch.setattr(obj, "get_object", lambda path: store["p"])
    h = auth(tokens["admin_a"], SITE_A)
    r = client.post("/api/team-calls/c1/recording", files={"file": ("r.webm", io.BytesIO(b"webmdata"), "video/webm")},
                    data={"seconds": "12"}, headers=h)
    assert r.status_code == 200, r.text
    rec = r.json()
    assert "storage_path" not in rec and rec["video"] is True
    asyncio.run(team_calls._end({**call, "ended_at": None}, "ended"))
    assert _call_msg(db)["call"]["recordings"][0]["id"] == rec["id"]
    assert client.get(f"/api/team-calls/c1/recordings/{rec['id']}", headers=auth(tokens["editor_a"], SITE_A)).content == b"webmdata"
    # Not in the call: no access.
    assert client.get(f"/api/team-calls/c1/recordings/{rec['id']}", headers=auth(tokens["network_admin"], SITE_A)).status_code == 404
    assert client.post("/api/team-calls/c1/recording", files={"file": ("r.webm", io.BytesIO(b"x"), "video/webm")},
                       headers=auth(tokens["member_b"])).status_code in (403, 404)


def _old_recording(db, rec_id="r1", by="admin-a", days=31, **extra):
    from datetime import datetime, timedelta, timezone
    at = (datetime.now(timezone.utc) - timedelta(days=days)).isoformat()
    rec = {"id": rec_id, "by": by, "storage_path": f"clara/call-recordings/{rec_id}.webm", "content_type": "video/webm",
           "size": 1000, "seconds": 60, "video": True, "at": at, **extra}
    asyncio.run(db.team_calls.update_one({"id": "c1"}, {"$push": {"recordings": rec}}))
    asyncio.run(db.chat_messages.update_one({"kind": "call", "call.id": "c1"}, {"$push": {"call.recordings": {k: v for k, v in rec.items() if k != "storage_path"}}}))


def test_after_30_days_the_maker_keeps_or_deletes_each_recording(client, tokens, db, monkeypatch):
    call = _setup(db, status="active", started_at="2026-12-08T10:00:05+00:00", joined=["admin-a", "editor-a"])
    asyncio.run(team_calls._end({**call, "ended_at": None}, "ended"))
    _old_recording(db, "r-old1")
    _old_recording(db, "r-old2")
    _old_recording(db, "r-new", days=3)
    _old_recording(db, "r-theirs", by="editor-a")
    deleted = []
    import services.object_storage as obj
    monkeypatch.setattr(obj, "delete_object", lambda path: deleted.append(path))

    h = auth(tokens["admin_a"], SITE_A)
    due = client.get("/api/team-calls/recordings/review", headers=h).json()["recordings"]
    assert {r["id"] for r in due} == {"r-old1", "r-old2"}          # only old ones, only their own
    assert all("storage_path" not in r for r in due)

    r = client.post("/api/team-calls/recordings/review", headers=h, json={"decisions": [
        {"call_id": "c1", "id": "r-old1", "action": "keep"},
        {"call_id": "c1", "id": "r-old2", "action": "delete"},
        {"call_id": "c1", "id": "r-theirs", "action": "delete"},   # not theirs: ignored
    ]})
    assert r.json() == {"kept": 1, "deleted": 1}
    assert deleted == ["clara/call-recordings/r-old2.webm"]
    left = {x["id"] for x in asyncio.run(db.team_calls.find_one({"id": "c1"}))["recordings"]}
    assert left == {"r-old1", "r-new", "r-theirs"}
    assert "r-old2" not in {x["id"] for x in _call_msg(db)["call"]["recordings"]}
    # Kept: not asked again until another 30 days have passed.
    assert client.get("/api/team-calls/recordings/review", headers=h).json()["recordings"] == []
    # The other person can't delete someone else's recording.
    assert client.delete("/api/team-calls/c1/recordings/r-old1", headers=auth(tokens["editor_a"], SITE_A)).status_code == 403
    assert client.delete("/api/team-calls/c1/recordings/r-old1", headers=h).status_code == 200
    assert deleted[-1].endswith("r-old1.webm")
