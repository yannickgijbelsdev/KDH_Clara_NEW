"""Rundown: PowerStudio playlist import, add above/below, and live sync."""
import asyncio

import fitz

from helpers import SITE_A, auth

ROWS = [
    ("18:00:00", "GRK TIJDSEIN", "ALGEMEEN", "00:00", "00:00:12"),
    ("18:00:10", "Dua Lipa", "Go easy", "00:03", "00:03:36"),
    ("18:03:44", "GRK Pub", "PUB IN", "00:00", "00:00:00"),
    ("18:03:45", "", "Spot one", "00:00", "00:00:40"),
    ("18:04:24", "Bruo Audio", "PathÃ© Genk", "00:00", "00:00:30"),
    ("18:04:54", "GRK Pub", "PUB OUT", "00:00", "00:00:00"),
    ("18:04:54", "Wham!", "Last Christmas", "00:00", "00:04:25"),
]


def _playlist_pdf() -> bytes:
    doc = fitz.open()
    page = doc.new_page()
    page.insert_text((320, 60), "Playlist", fontsize=20)
    page.insert_text((240, 120), "11-12-2026 - 18:00", fontsize=12)
    cols = (40, 100, 210, 480, 515)
    for x, h in zip(cols, ("Start time", "Artist", "Title", "Intro", "Duration")):
        page.insert_text((x, 160), h, fontsize=9)
    for n, row in enumerate(ROWS):
        for x, v in zip(cols, row):
            if v:
                page.insert_text((x, 175 + n * 15), v, fontsize=9)
    return doc.tobytes()


def _show(db):
    asyncio.run(db.shows.insert_one({"id": "show-1", "main_site_id": SITE_A, "team_id": "other-team",
                                     "title": "Social Club", "date": "2026-12-11", "start_time": "18:00"}))


def test_powerstudio_import_preview_and_append(client, tokens, db):
    _show(db)
    h = auth(tokens["admin_a"], SITE_A)
    files = {"file": ("Playlist.pdf", _playlist_pdf(), "application/pdf")}
    r = client.post("/api/shows/show-1/rundown/import?source=powerstudio&preview=true", files=files, headers=h)
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    assert [(i["type"], i["title"], i["duration"]) for i in items] == [
        ("item", "GRK TIJDSEIN – ALGEMEEN", "0:10"),
        ("music", "Dua Lipa – Go easy", "3:34"),
        ("ad", "Commercial break · 2 spots", "1:10"),
        ("music", "Wham! – Last Christmas", "4:25"),
    ]
    assert "Pathé Genk" in items[2]["notes"] and items[1]["notes"].startswith("Intro 0:03")
    assert asyncio.run(db.rundown_items.count_documents({"show_id": "show-1"})) == 0  # preview stores nothing

    r = client.post("/api/shows/show-1/rundown/import?source=powerstudio", files=files, headers=h)
    assert r.status_code == 200 and r.json()["imported"] == 4
    r = client.post("/api/shows/show-1/rundown/import?source=powerstudio&mode=replace", files=files, headers=h)
    assert asyncio.run(db.rundown_items.count_documents({"show_id": "show-1"})) == 4


def test_import_refuses_other_files_and_outsiders(client, tokens, db):
    _show(db)
    h = auth(tokens["admin_a"], SITE_A)
    r = client.post("/api/shows/show-1/rundown/import", files={"file": ("x.pdf", b"not a pdf", "application/pdf")}, headers=h)
    assert r.status_code == 400
    r = client.post("/api/shows/show-1/rundown/import", files={"file": ("p.pdf", _playlist_pdf(), "application/pdf")},
                    headers=auth(tokens["admin_a"], "site-b"))
    assert r.status_code in (403, 404)


def test_add_above_or_below_a_block(client, tokens, db):
    _show(db)
    h = auth(tokens["admin_a"], SITE_A)
    for t in ("A", "C"):
        client.post("/api/shows/show-1/rundown", json={"type": "talk", "title": t}, headers=h)
    r = client.post("/api/shows/show-1/rundown", json={"type": "talk", "title": "B", "position": 1}, headers=h)
    assert r.status_code == 201, r.text
    client.post("/api/shows/show-1/rundown", json={"type": "talk", "title": "Top", "position": 0}, headers=h)
    titles = [i["title"] for i in client.get("/api/shows/show-1/rundown", headers=h).json()]
    assert titles == ["Top", "A", "B", "C"]


def test_rundown_socket_opens_for_site_shows_and_syncs_outside_changes(client, tokens, db):
    _show(db)
    with client.websocket_connect(f"/api/ws/show/show-1?token={tokens['admin_a']}") as ws:
        # A change made outside this worker (MCP, another server process)...
        asyncio.run(db.rundown_items.insert_one({"id": "x1", "show_id": "show-1", "type": "talk", "title": "From MCP",
                                                 "notes": "", "duration": "", "order": 0, "created_at": "now"}))
        for _ in range(5):
            msg = ws.receive_json()
            if msg.get("type") == "items_reordered":
                break
        assert msg["type"] == "items_reordered" and msg["items"][0]["title"] == "From MCP"
