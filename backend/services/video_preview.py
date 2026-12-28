"""An animated WebP copy of an article's looping video.

Phones that refuse to autoplay video (iOS Low Power Mode, battery savers) do
keep animated pictures moving, so the embed page falls back to this copy. It is
made in the background after an upload, or the first time an older video is shown.
"""
import asyncio
import logging
import os
import tempfile

from database import db
from services import s3_storage as s3

logger = logging.getLogger(__name__)

MAX_SECONDS = 30
MAX_BYTES = 6 * 1024 * 1024
TIMEOUT_S = 300
SIZES = ((800, 15, 60), (640, 12, 45), (480, 10, 35))  # width, fps, quality: first one that fits

_tasks = {}      # video url -> running task
_failed = set()  # not tried again until a restart
_slot = asyncio.Semaphore(1)


def ffmpeg_args(src: str, out: str, width: int, fps: int, quality: int) -> list:
    return [
        "ffmpeg", "-y", "-hide_banner", "-loglevel", "error", "-threads", "2", "-t", str(MAX_SECONDS), "-i", src,
        "-map", "0:v:0", "-an", "-vf", f"fps={fps},scale='min({width},iw)':-2",
        "-c:v", "libwebp_anim", "-quality", str(quality), "-compression_level", "4", "-loop", "0", out,
    ]


async def _convert(src: str, out: str) -> bool:
    for width, fps, quality in SIZES:
        proc = await asyncio.create_subprocess_exec(
            *ffmpeg_args(src, out, width, fps, quality),
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE)
        try:
            _, err = await asyncio.wait_for(proc.communicate(), TIMEOUT_S)
        except asyncio.TimeoutError:
            proc.kill()
            await proc.wait()
            raise RuntimeError("ffmpeg took too long")
        if proc.returncode != 0:
            raise RuntimeError(err.decode(errors="ignore")[-500:] or f"ffmpeg exited with code {proc.returncode}")
        if os.path.getsize(out) <= MAX_BYTES:
            return True
    return False


async def _make(content_id: str, video: dict) -> None:
    url, key = video["url"], video["file_storage_key"]
    try:
        async with _slot:
            with tempfile.TemporaryDirectory(prefix="vstill_") as tmp:
                out = os.path.join(tmp, "still.webp")
                if not await _convert(url, out):
                    raise RuntimeError("too large, even at the smallest size")
                still_key = f"{os.path.splitext(key)[0]}_still.webp"
                still_url = await asyncio.to_thread(s3.upload_local_file_to_s3, out, still_key, "image/webp")
        res = await db.content_items.update_one(
            {"id": content_id, "featured_video.url": url},
            {"$set": {"featured_video.still_url": still_url, "featured_video.still_storage_key": still_key}})
        if not res.matched_count:  # the video was replaced or removed meanwhile
            await s3.delete_file_from_s3(still_key)
    except Exception as e:
        _failed.add(url)
        logger.warning("No animated copy of the video of article %s: %s", content_id, e)
    finally:
        _tasks.pop(url, None)


def schedule(content_id: str, video: dict) -> None:
    """Make the copy in the background, once per video."""
    url = video.get("url")
    if not url or not video.get("file_storage_key") or url in _tasks or url in _failed or not s3.is_s3_configured():
        return
    _tasks[url] = asyncio.create_task(_make(content_id, video))
