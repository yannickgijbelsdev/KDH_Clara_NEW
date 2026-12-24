"""Live video on a Video Endpoint, sent by Clara Frames Studio.

The studio sends the broadcast in short pieces (MPEG-TS, about four seconds).
The last minute is kept on disk, the list of pieces in `live` on the endpoint.
Viewers get it as HLS, through the player page of the endpoint.
"""
import json
import os
import secrets
import shutil
from datetime import datetime, timezone
from html import escape
from pathlib import Path

from pymongo import ReturnDocument

from database import ROOT_DIR, db

LIVE_DIR = ROOT_DIR / "uploads" / "live_video"
WATCH_PATH = "/api/videos/watch/"
KEEP = 12              # pieces on disk
LISTED = 8             # pieces in the playlist
START_WITH = 3         # pieces before viewers may start, so a short delay does not stop the picture
LIVE_FOR = 30          # seconds without a new piece until the endpoint is no longer live
MAX_PIECE_BYTES = 32 * 1024 * 1024


class Busy(Exception):
    pass


def base_url() -> str:
    base = os.environ.get("PUBLIC_API_BASE") or os.environ.get("REACT_APP_BACKEND_URL") or "https://clr.koodh.com"
    return base.rstrip("/")


def player_url(endpoint_id: str) -> str:
    return f"{base_url()}{WATCH_PATH}{endpoint_id}"


def player_html(endpoint_id: str) -> str:
    return (f'<iframe src="{player_url(endpoint_id)}" width="100%" height="450" frameborder="0" '
            'allow="autoplay; fullscreen; picture-in-picture" allowfullscreen></iframe>')


def seconds_ago(live: dict) -> float:
    try:
        return (datetime.now(timezone.utc) - datetime.fromisoformat(live["last_at"])).total_seconds()
    except (KeyError, TypeError, ValueError):
        return float("inf")


def is_live(item: dict) -> bool:
    live = item.get("live") or {}
    return bool(live.get("pieces")) and not live.get("ended") and seconds_ago(live) < LIVE_FOR


def piece_path(endpoint_id: str, file: str) -> Path:
    return LIVE_DIR / endpoint_id / file


async def add_piece(item: dict, source: str, run: str, number: int, duration: float, data: bytes) -> None:
    """Add the next piece. `source` is one output of one studio, `run` changes when
    its stream starts again, `number` counts up within a run."""
    live = item.get("live") or {}
    if is_live(item) and live.get("source") != source:
        raise Busy()
    if live.get("run") == run and number <= live.get("number", -1):
        return  # sent twice, because the answer to the first one got lost
    # Players must know where the timeline jumps.
    jump = live.get("run") != run or number != live.get("number", -1) + 1
    seq = live.get("seq", 0) + 1
    file = f"{seq}-{secrets.token_hex(4)}.ts"
    path = piece_path(item["id"], file)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    now = datetime.now(timezone.utc).isoformat()
    was_live = is_live(item)
    # The numbering goes on after a pause, because players that are still open already use it.
    pieces = (live.get("pieces") or [])[-(KEEP - 1):] if was_live else []
    pieces.append({"file": file, "seconds": round(duration, 3), "jumps": live.get("jumps", 0) + (1 if jump else 0)})
    new = {"source": source, "run": run, "number": number, "seq": seq, "jumps": pieces[-1]["jumps"], "pieces": pieces,
           "last_at": now, "started_at": live.get("started_at") if was_live else now, "ended": False}
    # Only if nobody else added a piece in the meantime.
    saved = await db.video_endpoints.find_one_and_update(
        {"id": item["id"], "live.seq": live.get("seq")}, {"$set": {"live": new}}, return_document=ReturnDocument.AFTER)
    if not saved:
        path.unlink(missing_ok=True)
        raise Busy()
    keep = {p["file"] for p in pieces}
    for old in path.parent.iterdir():
        if old.name not in keep:
            old.unlink(missing_ok=True)


async def end(item: dict, source: str) -> None:
    if (item.get("live") or {}).get("source") == source:
        await db.video_endpoints.update_one({"id": item["id"], "live.source": source}, {"$set": {"live.ended": True}})


def remove_files(endpoint_id: str) -> None:
    shutil.rmtree(LIVE_DIR / endpoint_id, ignore_errors=True)


def playlist(item: dict) -> str | None:
    """The HLS playlist, or None when there is nothing to watch."""
    live = item.get("live") or {}
    pieces = (live.get("pieces") or [])[-LISTED:]
    if not pieces or seconds_ago(live) > LIVE_FOR * 2 or (len(pieces) < START_WITH and not live.get("ended")):
        return None
    lines = ["#EXTM3U", "#EXT-X-VERSION:3",
             f"#EXT-X-TARGETDURATION:{max(4, *(round(p['seconds'] + 0.5) for p in pieces))}",
             f"#EXT-X-MEDIA-SEQUENCE:{live['seq'] - len(pieces) + 1}",
             f"#EXT-X-DISCONTINUITY-SEQUENCE:{pieces[0]['jumps']}"]
    before = pieces[0]["jumps"]
    for p in pieces:
        if p["jumps"] != before:
            lines.append("#EXT-X-DISCONTINUITY")
            before = p["jumps"]
        lines += [f"#EXTINF:{p['seconds']:.3f},", p["file"]]
    if live.get("ended"):
        lines.append("#EXT-X-ENDLIST")
    return "\n".join(lines) + "\n"


PLAYER = """<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>%(title)s</title>
<style>
html,body{margin:0;height:100%%;background:#09090b;font:500 15px/1.4 system-ui,sans-serif;color:#fff}
video{position:absolute;inset:0;width:100%%;height:100%%;object-fit:contain}
#wait{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:24px;
background:#09090b center/cover no-repeat}
#wait span{background:rgba(9,9,11,.72);padding:10px 18px;border-radius:999px}
#sound{position:absolute;left:16px;top:16px;border:0;border-radius:999px;padding:10px 18px;font:inherit;background:#fff;color:#09090b;cursor:pointer}
.card #wait{font-size:12px;padding:12px}
[hidden]{display:none!important}
</style></head><body>
<video id="video" playsinline controls hidden></video>
<div id="wait"><span>The broadcast has not started yet</span></div>
<button id="sound" type="button" hidden>Turn on sound</button>
<script nonce="%(nonce)s" src="%(watch)shls.js"></script>
<script nonce="%(nonce)s">
const source = %(source)s, poster = %(poster)s;
const video = document.getElementById("video"), wait = document.getElementById("wait"), sound = document.getElementById("sound");
let hls = null, playing = false, seen = false;
// On the cards in Clara (?card): only the picture, and no video while nobody looks at the page.
const card = new URLSearchParams(location.search).has("card");
if (card) { document.body.className = "card"; video.controls = false; video.muted = true; }
if (poster) wait.style.backgroundImage = "url(" + JSON.stringify(poster) + ")";
function show(on) {
  playing = on; video.hidden = !on; wait.hidden = on;
  if (!on) { sound.hidden = true; wait.firstElementChild.textContent = seen ? "The broadcast has ended" : "The broadcast has not started yet"; }
}
function stop() {
  if (hls) { hls.destroy(); hls = null; }
  video.removeAttribute("src"); video.load(); show(false);
}
function play() {
  // A browser may refuse sound until the visitor clicks.
  video.play().catch(() => { video.muted = true; sound.hidden = false; return video.play(); }).catch(() => {});
}
function start() {
  seen = true; show(true);
  if (window.Hls && Hls.isSupported()) {
    let mended = 0;
    hls = new Hls({ liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 7, backBufferLength: 30 });
    hls.on(Hls.Events.MANIFEST_PARSED, play);
    hls.on(Hls.Events.ERROR, (_, e) => {
      if (!e.fatal) return;
      if (e.type === Hls.ErrorTypes.MEDIA_ERROR && Date.now() - mended > 5000) { mended = Date.now(); hls.recoverMediaError(); play(); }
      else stop();
    });
    hls.loadSource(source); hls.attachMedia(video);
  } else { video.src = source; play(); }
}
video.addEventListener("ended", stop);
video.addEventListener("error", () => { if (!hls && playing) stop(); });
video.addEventListener("volumechange", () => { if (!video.muted) sound.hidden = true; });
sound.addEventListener("click", () => { video.muted = false; sound.hidden = true; });
async function check() {
  if (playing || (card && document.hidden)) return;
  try {
    const answer = await fetch(source, { cache: "no-store" });
    if (answer.ok && !(await answer.text()).includes("#EXT-X-ENDLIST") && !playing && !(card && document.hidden)) start();
  } catch { /* try again */ }
}
async function look() {
  await check();
  setTimeout(look, 5000);
}
if (card) document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else check(); });
look();
</script></body></html>"""


def player_page(item: dict) -> tuple[str, str]:
    """The player of an endpoint, to show in an iframe, and its Content-Security-Policy."""
    def script_text(value) -> str:
        return json.dumps(value).replace("<", "\\u003c")

    nonce = secrets.token_urlsafe(16)
    poster = (item.get("poster_url") or "").strip()
    page = PLAYER % {
        "title": escape(item.get("name") or "Live"), "nonce": nonce, "watch": WATCH_PATH,
        "source": script_text(f"{WATCH_PATH}{item['id']}/live.m3u8"),
        "poster": script_text(poster if poster.startswith("https://") else ""),
    }
    csp = (f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'unsafe-inline'; img-src https:; media-src 'self' blob:; "
           "connect-src 'self'; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors *")
    return page, csp
