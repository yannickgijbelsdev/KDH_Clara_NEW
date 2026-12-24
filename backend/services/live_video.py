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
button{border:0;border-radius:999px;font:inherit;background:#fff;color:#09090b;cursor:pointer;display:flex;align-items:center;gap:8px}
button svg{width:20px;height:20px;fill:currentColor;flex:none}
#buttons{position:absolute;left:16px;top:16px;display:flex;gap:8px}
#sound{padding:10px 18px 10px 14px}
#cast{padding:10px}
#casting{position:absolute;inset:0;display:flex;flex-direction:column;gap:14px;align-items:center;justify-content:center;text-align:center;padding:24px;background:#09090b}
#casting button{padding:10px 18px}
.card #wait{font-size:12px;padding:12px}
[hidden]{display:none!important}
</style></head><body>
<video id="video" playsinline controls muted hidden x-webkit-airplay="allow"></video>
<div id="wait"><span>The broadcast has not started yet</span></div>
<div id="casting" hidden><span></span><button id="uncast" type="button"></button></div>
<div id="buttons"><button id="sound" type="button" hidden><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12a9 9 0 0 0-7-8.77v2.06A7 7 0 0 1 19 12zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg><span></span></button>
<button id="cast" type="button" hidden></button></div>
<script nonce="%(nonce)s" src="%(watch)shls.js"></script>
<script type="module" nonce="%(nonce)s">
const source = %(source)s, poster = %(poster)s;
const video = document.getElementById("video"), wait = document.getElementById("wait"), sound = document.getElementById("sound");
const tv = document.getElementById("cast"), casting = document.getElementById("casting"), uncast = document.getElementById("uncast");
const text = (navigator.language || "").toLowerCase().startsWith("nl") ? {
  before: "De uitzending is nog niet begonnen", after: "De uitzending is afgelopen", sound: "Geluid aan",
  cast: "Afspelen op je tv (Chromecast)", airplay: "Afspelen via AirPlay", on: "Speelt af op ", tv: "je tv", stop: "Stop op tv",
} : {
  before: "The broadcast has not started yet", after: "The broadcast has ended", sound: "Turn on sound",
  cast: "Play on your TV (Chromecast)", airplay: "Play with AirPlay", on: "Playing on ", tv: "your TV", stop: "Stop on TV",
};
wait.firstElementChild.textContent = text.before;
sound.lastElementChild.textContent = text.sound; uncast.textContent = text.stop;
let hls = null, playing = false, seen = false, away = false, canCast = false;
// Safari plays HLS by itself, and only then it can send the video to AirPlay.
const airplay = "WebKitPlaybackTargetAvailabilityEvent" in window;
// On the cards in Clara (?card): only the picture, and no video while nobody looks at the page.
const card = new URLSearchParams(location.search).has("card");
if (card) { document.body.className = "card"; video.controls = false; }
if (poster) wait.style.backgroundImage = "url(" + JSON.stringify(poster) + ")";
function show(on) {
  playing = on; video.hidden = !on; wait.hidden = on;
  if (!on) wait.firstElementChild.textContent = seen ? text.after : text.before;
  buttons();
}
function buttons() {
  sound.hidden = card || !playing || !video.muted;
  tv.hidden = card || !playing || !canCast;
}
function stop() {
  if (hls) { hls.destroy(); hls = null; }
  video.removeAttribute("src"); video.load(); show(false);
}
function play() {
  // Starts without sound. After a pause in the broadcast the sound may still be on, which a browser can refuse.
  video.play().catch(() => { video.muted = true; return video.play(); }).catch(() => {});
}
function start() {
  seen = true; show(true);
  if (!airplay && window.Hls && Hls.isSupported()) {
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
video.addEventListener("volumechange", buttons);
sound.addEventListener("click", () => { video.muted = false; if (!video.volume) video.volume = 1; });
async function check() {
  if (playing || away || (card && document.hidden)) return;
  try {
    const answer = await fetch(source, { cache: "no-store" });
    if (answer.ok && !(await answer.text()).includes("#EXT-X-ENDLIST") && !playing && !away && !(card && document.hidden)) start();
  } catch { /* try again */ }
}
async function look() {
  await check();
  setTimeout(look, 5000);
}
if (card) document.addEventListener("visibilitychange", () => { if (document.hidden) stop(); else check(); });

function castButton(label, path) {
  canCast = true; tv.title = label; tv.setAttribute("aria-label", label);
  tv.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + path + '"/></svg>';
  buttons();
}
if (!card && airplay) {
  // Safari says when there is an AirPlay device nearby.
  video.addEventListener("webkitplaybacktargetavailabilitychanged", (e) => {
    if (e.availability === "available") castButton(text.airplay, "M6 22h12l-6-6-6 6zM21 3H3a2 2 0 0 0-2 2v12c0 1.1.9 2 2 2h4v-2H3V5h18v12h-4v2h4a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2z");
    else { canCast = false; buttons(); }
  });
  tv.addEventListener("click", () => video.webkitShowPlaybackTargetPicker());
} else if (!card && window.chrome && window.PresentationRequest) {
  // Chromecast, in Chrome and Edge. Google's script only loads after a click, so watching alone sends nothing to Google.
  let ready = null;
  const load = () => ready = ready || new Promise((resolve, reject) => {
    const script = document.createElement("script");
    const failed = () => { ready = null; script.remove(); reject(new Error("Cast is not available")); };
    window.__onGCastApiAvailable = (ok) => {
      if (!ok || !(window.cast && window.cast.framework)) return failed();
      const context = window.cast.framework.CastContext.getInstance();
      context.setOptions({ receiverApplicationId: chrome.cast.media.DEFAULT_MEDIA_RECEIVER_APP_ID,
        autoJoinPolicy: chrome.cast.AutoJoinPolicy.ORIGIN_SCOPED });
      context.addEventListener(window.cast.framework.CastContextEventType.SESSION_STATE_CHANGED, (e) => {
        const S = window.cast.framework.SessionState;
        if (e.sessionState === S.SESSION_STARTED || e.sessionState === S.SESSION_RESUMED) toTv(context.getCurrentSession());
        else if (e.sessionState === S.SESSION_ENDED) back();
      });
      resolve(context);
    };
    script.onerror = failed;
    script.src = "https://www.gstatic.com/cv/js/sender/v1/cast_sender.js?loadCastFramework=1";
    document.head.append(script);
  });
  const back = () => { away = false; casting.hidden = true; check(); };
  const toTv = async (session) => {
    away = true; stop(); wait.hidden = true; casting.hidden = false;
    casting.firstElementChild.textContent = text.on + (session.getCastDevice().friendlyName || text.tv);
    const media = new chrome.cast.media.MediaInfo(new URL(source, location.href).href, "application/vnd.apple.mpegurl");
    media.streamType = chrome.cast.media.StreamType.LIVE;
    media.metadata = new chrome.cast.media.GenericMediaMetadata();
    media.metadata.title = document.title;
    if (poster) media.metadata.images = [new chrome.cast.Image(poster)];
    try { await session.loadMedia(new chrome.cast.media.LoadRequest(media)); }
    catch { session.endSession(true); }
  };
  castButton(text.cast, "M21 3H3a2 2 0 0 0-2 2v3h2V5h18v14h-7v2h7a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zM1 18v3h3a3 3 0 0 0-3-3zm0-4v2a5 5 0 0 1 5 5h2a7 7 0 0 0-7-7zm0-4v2a9 9 0 0 1 9 9h2A11 11 0 0 0 1 10z");
  // The visitor may close the list of devices again: nothing to do then.
  tv.addEventListener("click", () => load().then((context) => context.requestSession()).catch(() => {}));
  uncast.addEventListener("click", () => load().then((context) => context.endCurrentSession(true)).catch(() => {}));
}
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
    csp = (f"default-src 'none'; script-src 'nonce-{nonce}' https://www.gstatic.com; style-src 'unsafe-inline'; img-src https:; media-src 'self' blob:; "
           "connect-src 'self'; worker-src blob:; base-uri 'none'; form-action 'none'; frame-ancestors *")
    return page, csp
