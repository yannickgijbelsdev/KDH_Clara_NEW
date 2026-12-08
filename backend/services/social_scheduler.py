"""Background worker for scheduled social posts and LinkedIn token refresh."""
import asyncio
import logging
from datetime import datetime, timedelta, timezone

from database import db
from services.social_publish import publish_post, refresh_linkedin_token

logger = logging.getLogger(__name__)


class SocialScheduler:
    def __init__(self, interval: int = 60):
        self.interval = interval
        self.running = False
        self.task = None
        self._last_refresh = None

    async def start(self):
        if self.running:
            return
        self.running = True
        # Posts stuck in "publishing" after a restart go back to the queue.
        await db.social_posts.update_many(
            {"status": "publishing", "scheduled_at": {"$ne": None}},
            {"$set": {"status": "scheduled"}},
        )
        self.task = asyncio.create_task(self._loop())
        logger.info("Social scheduler started")

    async def stop(self):
        self.running = False
        if self.task:
            self.task.cancel()
            try:
                await self.task
            except asyncio.CancelledError:
                pass
        logger.info("Social scheduler stopped")

    async def _loop(self):
        while self.running:
            try:
                await self._publish_due()
                await self._refresh_tokens()
            except Exception as e:
                logger.error("Social scheduler error: %s", e)
            await asyncio.sleep(self.interval)

    async def _publish_due(self):
        now = datetime.now(timezone.utc).isoformat()
        due = await db.social_posts.find(
            {"status": "scheduled", "scheduled_at": {"$lte": now}}, {"_id": 0}
        ).to_list(50)
        for post in due:
            # Claim the row first so two workers never post twice.
            claimed = await db.social_posts.update_one(
                {"id": post["id"], "status": "scheduled"}, {"$set": {"status": "publishing"}}
            )
            if claimed.modified_count:
                await publish_post(post)

    async def _refresh_tokens(self):
        now = datetime.now(timezone.utc)
        if self._last_refresh and now - self._last_refresh < timedelta(hours=6):
            return
        self._last_refresh = now
        from routers.social import _app_creds

        soon = (now + timedelta(days=7)).isoformat()
        accounts = await db.social_accounts.find(
            {"network": "linkedin", "token_expires_at": {"$ne": None, "$lte": soon}}, {"_id": 0}
        ).to_list(100)
        for acc in accounts:
            creds = await _app_creds(acc["main_site_id"], "linkedin")
            if not creds or not await refresh_linkedin_token(acc, creds["client_id"], creds["client_secret"]):
                if acc.get("token_expires_at", "") <= now.isoformat():
                    await db.social_accounts.update_one(
                        {"id": acc["id"]}, {"$set": {"status": "expired"}}
                    )


social_scheduler = SocialScheduler()
