"""Chat: sent and read marks."""
import asyncio

from helpers import SITE_A, auth


def _thread(db):
    asyncio.run(db.chat_threads.insert_one({"id": "th1", "type": "private", "member_ids": ["admin-a", "editor-a"],
                                            "main_site_id": SITE_A, "created_by": "admin-a",
                                            "created_at": "2026-12-08T10:00:00+00:00", "updated_at": "2026-12-08T10:00:00+00:00"}))
    asyncio.run(db.chat_messages.insert_one({"id": "m1", "thread_id": "th1", "user_id": "admin-a", "body": "Hi",
                                             "created_at": "2026-12-08T10:01:00+00:00"}))


def test_read_marks(client, tokens, db):
    _thread(db)
    ha, he = auth(tokens["admin_a"], SITE_A), auth(tokens["editor_a"], SITE_A)
    r = client.get("/api/chat/threads/th1/reads", headers=ha)
    assert r.status_code == 200, r.text
    assert r.json()["messages"] == {"m1": {}}  # sent, not read
    assert client.post("/api/chat/threads/th1/read", headers=he).status_code == 204
    d = client.get("/api/chat/threads/th1/reads", headers=ha).json()
    assert "editor-a" in d["messages"]["m1"] and d["last_read"]["editor-a"]
    # Reading again doesn't move the first read time.
    first = d["messages"]["m1"]["editor-a"]
    client.post("/api/chat/threads/th1/read", headers=he)
    assert client.get("/api/chat/threads/th1/reads", headers=ha).json()["messages"]["m1"]["editor-a"] == first


def test_only_members_see_reads(client, tokens, db):
    _thread(db)
    r = client.get("/api/chat/threads/th1/reads", headers=auth(tokens["network_admin"], SITE_A))
    assert r.status_code in (403, 404)
