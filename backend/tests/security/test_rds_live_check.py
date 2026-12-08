"""De lichtere kalendercontrole van RDS vindt dezelfde live shows."""
import asyncio
from datetime import datetime, timedelta

from routers.rds_builder import BRUSSELS_TZ, check_live_shows_from_calendar


def test_live_show_found_with_station_from_title(db):
    now = datetime.now(BRUSSELS_TZ)
    start = (now - timedelta(minutes=30)).strftime("%H:%M")
    end = (now + timedelta(minutes=30)).strftime("%H:%M")
    if start > end:  # around midnight the window crosses days; keep the test simple
        return
    today = now.strftime("%Y-%m-%d")

    async def run():
        for name in await db.list_collection_names():
            await db[name].delete_many({})
        await db.rds_stations.insert_many([{"code": "grk"}, {"code": "mfy"}])
        await db.show_titles.insert_one({"name": "Middagshow", "rds_station": "grk"})
        await db.shows.insert_many([
            {"id": "s1", "title": "Middagshow", "status": "scheduled", "date": today,
             "start_time": start, "end_time": end, "rds_station": "none", "rundown": ["big"] * 50},
            {"id": "s2", "title": "Not on RDS", "status": "scheduled", "date": today,
             "start_time": start, "end_time": end, "rds_station": "none"},
        ])
        return await check_live_shows_from_calendar()

    live = asyncio.run(run())
    assert live["grk"]["id"] == "s1" and live["grk"]["title"] == "Middagshow"
    assert live["mfy"] is None
