"""MCP: filling in a show's rundown through the connector."""
import asyncio

from helpers import SITE_A
from test_mcp_publish_activity import _call, _connector, _rpc


def _show(db, **extra):
    asyncio.run(db.shows.insert_one({"id": "show-1", "main_site_id": SITE_A, "title": "Social Club",
                                     "date": "2026-12-12", "start_time": "10:00", "end_time": "12:00", **extra}))


def test_schedule_gives_show_id_and_rundown_can_be_filled(client, tokens, db):
    _show(db)
    t = _connector(client, tokens, "admin_a", scopes=("read", "rundown"))
    err, sched = _call(client, t, "get_schedule", site="site-a", date="2026-12-12")
    assert not err and sched["shows"][0]["id"] == "show-1"

    err, out = _call(client, t, "add_rundown_items", site="site-a", show_id="show-1", items=[
        {"type": "talk", "title": "Opening", "duration": "2:00", "notes": "Welcome"},
        {"type": "music", "title": "Song", "duration": "3:30"},
    ])
    assert not err and out["added"] == 2
    assert [i["title"] for i in out["items"]] == ["Opening", "Song"]

    err, out = _call(client, t, "add_rundown_items", site="site-a", show_id="show-1", position=2,
                     items=[{"type": "ad", "title": "Ads"}])
    assert [i["title"] for i in out["items"]] == ["Opening", "Ads", "Song"]

    song = out["items"][2]["id"]
    err, out = _call(client, t, "move_rundown_item", site="site-a", show_id="show-1", item_id=song, position=1)
    assert [i["title"] for i in out["items"]] == ["Song", "Opening", "Ads"]

    err, out = _call(client, t, "update_rundown_item", site="site-a", show_id="show-1", item_id=song, title="Intro song")
    assert not err and out["items"][0]["title"] == "Intro song" and out["items"][0]["duration"] == "3:30"

    err, out = _call(client, t, "delete_rundown_item", site="site-a", show_id="show-1", item_id=song)
    assert not err and [i["title"] for i in out["items"]] == ["Opening", "Ads"]

    # What the show page reads.
    stored = asyncio.run(db.rundown_items.find({"show_id": "show-1"}, {"_id": 0}).sort("order", 1).to_list(10))
    assert [(i["title"], i["order"]) for i in stored] == [("Opening", 0), ("Ads", 1)]
    assert stored[0]["created_by"]["id"] == "admin-a"


def test_rundown_needs_the_right_and_the_role(client, tokens, db):
    _show(db)
    # Connector without the rundown right: tool hidden and refused.
    t = _connector(client, tokens, "admin_a", scopes=("read",))
    names = {x["name"] for x in _rpc(client, t, "tools/list")["tools"]}
    assert "get_rundown" in names and "add_rundown_items" not in names
    assert _call(client, t, "add_rundown_items", site="site-a", show_id="show-1", items=[{"title": "x"}])[0]

    # A writer who isn't on the show may read but not change it...
    w = _connector(client, tokens, "editor_a", scopes=("read", "rundown"))
    assert not _call(client, w, "get_rundown", site="site-a", show_id="show-1")[0]
    err, msg = _call(client, w, "add_rundown_items", site="site-a", show_id="show-1", items=[{"title": "x"}])
    assert err and "rundown" in msg
    # ...unless they present it.
    asyncio.run(db.shows.update_one({"id": "show-1"}, {"$set": {"presenter_ids": ["editor-a"]}}))
    assert not _call(client, w, "add_rundown_items", site="site-a", show_id="show-1", items=[{"title": "x"}])[0]

    # Bad input is refused, other sites' shows are not reachable.
    assert _call(client, t, "get_rundown", site="site-a", show_id="nope")[0]
    a = _connector(client, tokens, "admin_a", scopes=("read", "rundown"))
    assert _call(client, a, "add_rundown_items", site="site-a", show_id="show-1", items=[{"title": "x", "type": "weather"}])[0]
    assert _call(client, a, "add_rundown_items", site="site-a", show_id="show-1", items=[{"title": "x", "duration": "lang"}])[0]


def test_drag_reorder_on_the_show_page_works_for_site_shows(client, tokens, db):
    from helpers import auth
    _show(db, team_id="some-other-team")
    h = auth(tokens["admin_a"], SITE_A)
    ids = []
    for title in ("A", "B", "C"):
        r = client.post("/api/shows/show-1/rundown", json={"type": "talk", "title": title}, headers=h)
        assert r.status_code == 201, r.text
        ids.append(r.json()["id"])
    r = client.put("/api/shows/show-1/rundown/reorder", json={"item_ids": [ids[2], ids[0], ids[1]]}, headers=h)
    assert r.status_code == 200, r.text
    assert [i["title"] for i in r.json()] == ["C", "A", "B"]
    # Someone from another site can't reorder it.
    r = client.put("/api/shows/show-1/rundown/reorder", json={"item_ids": ids}, headers=auth(tokens["admin_a"], "site-b"))
    assert r.status_code in (403, 404)


def test_inbox_socket_pushes_mcp_activity_right_away(client, tokens, db):
    t = _connector(client, tokens, "admin_a", scopes=("read",))
    with client.websocket_connect(f"/api/ws/inbox?token={tokens['admin_a']}") as ws:
        assert ws.receive_json()["type"] == "hello"
        _call(client, t, "list_sites")
        ws.send_text('{"type":"ping"}')
        seen = [ws.receive_json() for _ in range(2)]
    mcp = [m for m in seen if m["type"] == "mcp"]
    assert mcp and mcp[0]["items"][0]["tool"] == "list_sites"
