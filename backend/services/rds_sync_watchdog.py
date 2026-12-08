"""Keeps the RDS show cache in line with the calendar.

The monitor flags a station as out of sync when the calendar has a live
show and the cache does not, or the other way round. When that lasts for
GRACE_SECONDS the watchdog runs the same force refresh as the button on
the RDS monitor. If the refresh does not settle it, the next attempt
waits twice as long, up to MAX_BACKOFF_SECONDS, so a broken calendar
entry cannot keep the RDS output resetting every few seconds.
"""
import asyncio
import logging
import time

logger = logging.getLogger(__name__)

CHECK_EVERY_SECONDS = 5
GRACE_SECONDS = 15
MAX_BACKOFF_SECONDS = 300


async def out_of_sync_stations():
    """Station code -> reason, for every station whose cache disagrees with the calendar."""
    from routers.rds_builder import check_live_shows_from_calendar, db

    calendar = await check_live_shows_from_calendar()
    stale = {}
    for station, calendar_show in calendar.items():
        cached = await db.rds_cached_rundowns.find_one(
            {"is_active": True, "rds_station": {"$in": [station, "both"]}},
            {"_id": 1},
        )
        if calendar_show and not cached:
            stale[station] = "Calendar shows live show but cache is empty"
        elif not calendar_show and cached:
            stale[station] = "Cache shows live show but calendar says no show"
    return stale


class RDSSyncWatchdog:
    def __init__(self):
        self._task = None
        self._since = None
        self._next_try_after = GRACE_SECONDS

    async def start(self):
        if self._task is None:
            self._task = asyncio.create_task(self._run())

    async def stop(self):
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def _run(self):
        while True:
            try:
                await self.check()
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # keep watching, whatever one check does
                logger.warning("RDS sync check failed: %s", exc)
            await asyncio.sleep(CHECK_EVERY_SECONDS)

    async def check(self, now=None):
        now = time.monotonic() if now is None else now
        stale = await out_of_sync_stations()
        if not stale:
            if self._since is not None:
                logger.info("RDS cache back in sync")
            self._since = None
            self._next_try_after = GRACE_SECONDS
            return False

        if self._since is None:
            self._since = now
            return False
        if now - self._since < self._next_try_after:
            return False

        from routers.rds_builder import run_force_refresh
        from services.audit import log_action

        logger.info("RDS cache out of sync for %ss (%s), forcing a refresh",
                    int(now - self._since), ", ".join(f"{k}: {v}" for k, v in stale.items()))
        await run_force_refresh()
        await log_action(action="rds_force_refresh", category="rds", user_name="RDS sync watchdog",
                         details={"out_of_sync": stale})
        # Start the clock again; if this did not settle it, wait longer next time.
        self._since = now
        self._next_try_after = min(self._next_try_after * 2, MAX_BACKOFF_SECONDS)
        return True


rds_sync_watchdog = RDSSyncWatchdog()
