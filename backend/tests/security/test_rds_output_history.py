"""Named RDS outputs (streaming, dab, fm) show on the monitor, each with its own history."""
import asyncio

import routers.rds_builder as rds_router
from services import rds_builder_scheduler as sched

CFG = {"id": "out-dab", "name": "DAB+", "slug": "dab", "station": "tst", "enabled": True, "items": []}


def _setup(db):
    sched._last_output_text.clear()
    rds_router._monitor_cache.clear()
    asyncio.run(db.rds_stations.insert_one({"code": "tst", "name": "Test"}))
    asyncio.run(db.rds_outputs.insert_one(dict(CFG)))
    asyncio.run(db.rds_output_states.insert_one({"output_id": "out-dab", "current_text": "Song B", "current_item_type": "now_playing"}))


def test_only_real_changes_are_logged(db):
    _setup(db)
    for text, kind in [("Song A", "now_playing"), ("Song A", "now_playing"),
                       ("Hello", "custom_text"), ("Song B", "now_playing")]:
        asyncio.run(sched.log_output_change(db, CFG, text, kind))
    rows = asyncio.run(db.rds_named_output_history.find({"output_id": "out-dab"}).to_list(10))
    assert [r["text"] for r in rows] == ["Song A", "Song B"]


def test_monitor_lists_outputs_with_history(client, db):
    _setup(db)
    asyncio.run(sched.log_output_change(db, CFG, "Song B", "now_playing"))
    r = client.get("/api/rds-builder/monitor?stations=tst")
    assert r.status_code == 200, r.text
    outs = r.json()["stations"]["tst"]["outputs"]
    assert [o["slug"] for o in outs] == ["dab"]
    assert outs[0]["current_text"] == "Song B"
    assert [h["text"] for h in outs[0]["history"]] == ["Song B"]
    assert "items" not in outs[0]

    h = client.get("/api/rds-builder/monitor/outputs/out-dab/history?limit=5000")
    assert h.status_code == 200 and [x["text"] for x in h.json()] == ["Song B"]
