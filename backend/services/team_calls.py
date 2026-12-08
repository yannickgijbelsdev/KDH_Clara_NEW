"""Internal calls between colleagues on the same site.

Each signed-in user keeps one socket open (`/ws/team-calls`). The socket
carries ringing, joining, leaving and the WebRTC handshake. Audio and video
go browser to browser; the server only passes messages along.

Messages go straight to the target socket when it lives in this process and
otherwise through `db.team_call_signals`, which every socket polls, so calls
also work when several workers run.
"""
import asyncio
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Dict, Iterable, Optional, Set

from fastapi import WebSocket

from database import db

logger = logging.getLogger(__name__)

RING_SECONDS = 40
MAX_PARTICIPANTS = 8
_POLL = 0.4

_sockets: Dict[str, Set[WebSocket]] = {}
_indexed = False


def _now() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: Optional[datetime] = None) -> str:
    return (dt or _now()).isoformat()


async def _ensure_indexes():
    global _indexed
    if _indexed:
        return
    _indexed = True
    try:
        await db.team_call_signals.create_index("to")
        await db.team_call_signals.create_index("expires_at", expireAfterSeconds=0)
        await db.team_calls.create_index([("main_site_id", 1), ("created_at", -1)])
    except Exception as e:  # indexes are a nicety, never fatal
        logger.warning(f"team call indexes: {e}")


def ice_servers() -> list:
    """STUN always; TURN when configured (needed behind strict NATs)."""
    servers = [{"urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"]}]
    turn = os.environ.get("TURN_URL")
    if turn:
        servers.append({
            "urls": [u.strip() for u in turn.split(",") if u.strip()],
            "username": os.environ.get("TURN_USERNAME", ""),
            "credential": os.environ.get("TURN_CREDENTIAL", ""),
        })
    return servers


async def user_card(user_id: str) -> dict:
    u = await db.users.find_one({"id": user_id}, {"_id": 0, "id": 1, "name": 1, "email": 1, "avatar": 1, "avatar_url": 1}) or {"id": user_id}
    return {k: u.get(k) for k in ("id", "name", "email", "avatar", "avatar_url")}


async def can_use_site(user: dict, main_site_id: str) -> bool:
    if user.get("is_system_admin") or user.get("role") in ("system_admin", "network_admin") or user.get("is_network_admin"):
        return True
    return bool(await db.main_site_users.find_one({"main_site_id": main_site_id, "user_id": user["id"]}, {"_id": 1}))


async def site_members(main_site_id: str, user_ids: Iterable[str]) -> list:
    ids = list({u for u in user_ids if u})
    if not ids:
        return []
    rows = await db.main_site_users.find(
        {"main_site_id": main_site_id, "user_id": {"$in": ids}}, {"_id": 0, "user_id": 1}
    ).to_list(len(ids))
    return [r["user_id"] for r in rows]


# ── Who can be called ────────────────────────────────────────────────

STATUS_TEXT = {
    "focus": "is focusing",
    "dnd": "is on Do not disturb",
    "away": "is away",
    "offline": "is not online",
}


async def availability_detail(user_id: str, caller_id: Optional[str] = None) -> dict:
    """Status, since when, and whether `caller_id` may ring this person.

    Online rings when Clara is open. Focus rings only for the people the
    person allowed. Away, Do not disturb and offline never ring."""
    from services import inbox
    doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "status": 1, "status_since": 1, "online_until": 1, "focus": 1}) or {}
    status = await inbox.get_status(user_id)  # also ends an expired focus session
    if status != doc.get("status"):
        doc = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "status": 1, "status_since": 1, "online_until": 1, "focus": 1}) or {}
    last_seen = doc.get("online_until")
    connected = (last_seen or "") > iso()
    # In a call right now: busy, whatever the chosen status (yellow).
    in_call = await current_call_of(user_id)
    if in_call:
        return {"status": "in_call", "since": in_call["since"], "with": in_call["with"], "callable": False}
    if status in ("dnd", "away"):
        return {"status": status, "since": doc.get("status_since"), "callable": False}
    if not connected:
        return {"status": "offline", "since": last_seen, "callable": False}
    if status == "focus":
        allowed = bool(caller_id) and caller_id in ((doc.get("focus") or {}).get("allow_people") or [])
        if not allowed and caller_id:
            allowed = await inbox.support_gets_through(user_id, "call", caller_id)
        return {"status": "focus", "since": doc.get("status_since"), "until": (doc.get("focus") or {}).get("until"), "callable": allowed}
    # Signed in, but no mouse or keyboard for a while (grey); calls still ring.
    idle = await db.user_presence.find_one({"user_id": user_id}, {"_id": 0, "idle_since": 1})
    if (idle or {}).get("idle_since"):
        return {"status": "idle", "since": idle["idle_since"], "callable": True}
    return {"status": "online", "since": doc.get("status_since"), "callable": True}


async def current_call_of(user_id: str) -> Optional[dict]:
    """The call someone is in now, and with whom (names of the others)."""
    call = await db.team_calls.find_one({"status": "active", "joined": user_id}, {"_id": 0, "joined": 1, "participants": 1, "started_at": 1})
    if not call:
        return None
    others = [u for u in call.get("joined") or [] if u != user_id] or [u for u in call.get("participants") or [] if u != user_id]
    names = []
    for uid in others[:3]:
        names.append((await user_card(uid)).get("name") or "a colleague")
    return {"since": call.get("started_at"), "with": names, "count": len(others)}


async def availability(user_id: str, caller_id: Optional[str] = None) -> str:
    return (await availability_detail(user_id, caller_id))["status"]


async def availability_details(user_ids: Iterable[str], caller_id: Optional[str] = None) -> Dict[str, dict]:
    return {u: await availability_detail(u, caller_id) for u in {u for u in user_ids if u}}


async def availability_many(user_ids: Iterable[str], caller_id: Optional[str] = None) -> Dict[str, str]:
    return {u: d["status"] for u, d in (await availability_details(user_ids, caller_id)).items()}


# ── Delivery ─────────────────────────────────────────────────────────

def register(user_id: str, ws: WebSocket):
    _sockets.setdefault(user_id, set()).add(ws)


def unregister(user_id: str, ws: WebSocket):
    socks = _sockets.get(user_id)
    if socks:
        socks.discard(ws)
        if not socks:
            _sockets.pop(user_id, None)


async def send(user_id: str, message: dict):
    socks = list(_sockets.get(user_id) or [])
    delivered = False
    for ws in socks:
        try:
            await ws.send_json(message)
            delivered = True
        except Exception:
            unregister(user_id, ws)
    if not delivered:
        await db.team_call_signals.insert_one({
            "id": str(uuid.uuid4()),
            "to": user_id,
            "message": message,
            "expires_at": _now() + timedelta(seconds=60),
        })


async def send_many(user_ids: Iterable[str], message: dict, skip: Optional[str] = None):
    for uid in {u for u in user_ids if u and u != skip}:
        await send(uid, message)


async def pump(user_id: str, ws: WebSocket):
    """Hand over messages that were parked for this user by another worker."""
    while True:
        await asyncio.sleep(_POLL)
        rows = await db.team_call_signals.find({"to": user_id}, {"_id": 0}).sort("expires_at", 1).to_list(50)
        if not rows:
            continue
        await db.team_call_signals.delete_many({"id": {"$in": [r["id"] for r in rows]}})
        for r in rows:
            await ws.send_json(r["message"])


# ── Call lifecycle ───────────────────────────────────────────────────

def public(call: dict) -> dict:
    return {k: call.get(k) for k in (
        "id", "main_site_id", "caller_id", "participants", "joined", "declined",
        "video", "status", "thread_id", "created_at", "started_at",
    )}


async def start(user: dict, main_site_id: str, user_ids: list, video: bool, thread_id: Optional[str]):
    await _ensure_indexes()
    if not main_site_id or not await can_use_site(user, main_site_id):
        return {"type": "error", "message": "You can only call colleagues on a site you belong to."}
    callees = [u for u in await site_members(main_site_id, user_ids) if u != user["id"]]
    if not callees:
        return {"type": "error", "message": "Nobody on this site to call."}
    callees = callees[: MAX_PARTICIPANTS - 1]
    detail = await availability_details(callees, user["id"])
    skipped = [{**(await user_card(u)), **detail[u]} for u in callees if not detail[u]["callable"]]
    callees = [u for u in callees if detail[u]["callable"]]
    if skipped:
        await _tried_to_call(user, main_site_id, [p["id"] for p in skipped], thread_id, video)
    if not callees:
        return {"type": "unavailable", "people": skipped}
    busy = await db.team_calls.find_one({"status": {"$in": ["ringing", "active"]}, "joined": user["id"]}, {"_id": 0, "id": 1})
    if busy:
        return {"type": "error", "message": "You are already in a call."}
    call = {
        "id": str(uuid.uuid4()),
        "main_site_id": main_site_id,
        "caller_id": user["id"],
        "participants": [user["id"], *callees],
        "joined": [user["id"]],
        "declined": [],
        "video": bool(video),
        "status": "ringing",
        "thread_id": thread_id,
        "created_at": iso(),
        "started_at": None,
        "ended_at": None,
    }
    await db.team_calls.insert_one(dict(call))
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1})
    people = [await user_card(u) for u in call["participants"]]
    await send_many(callees, {
        "type": "incoming",
        "call": public(call),
        "from": await user_card(user["id"]),
        "people": people,
        "site_name": (site or {}).get("name"),
    })
    return {"type": "started", "call": public(call), "people": people, "skipped": skipped}


async def _tried_to_call(user: dict, main_site_id: str, user_ids: list, thread_id: Optional[str], video: bool):
    """Let people who weren't rung know someone tried; it waits in their bundle."""
    try:
        from services import inbox
        caller = await user_card(user["id"])
        await inbox.notify(
            user_ids, "call",
            f"{caller.get('name') or 'A colleague'} tried to {'video ' if video else ''}call you",
            "It didn't ring because of your status. Open the team chat to call back.",
            link="chat" + (f"?thread={thread_id}" if thread_id else ""),
            main_site_id=main_site_id,
            actor=caller,
        )
    except Exception as e:
        logger.warning(f"tried-to-call notice failed: {e}")


async def _load(call_id: str) -> Optional[dict]:
    return await db.team_calls.find_one({"id": call_id}, {"_id": 0})


async def accept(user: dict, call_id: str):
    call = await _load(call_id)
    if not call or user["id"] not in call["participants"] or call["status"] not in ("ringing", "active"):
        return {"type": "gone", "call_id": call_id}
    others = [u for u in call["joined"] if u != user["id"]]
    now = iso()
    await db.team_calls.update_one({"id": call_id}, {
        "$addToSet": {"joined": user["id"]},
        "$set": {"status": "active", "started_at": call.get("started_at") or now},
    })
    me = await user_card(user["id"])
    await send_many(others, {"type": "joined", "call_id": call_id, "user": me})
    # Other tabs of this user stop ringing.
    await send(user["id"], {"type": "answered_elsewhere", "call_id": call_id})
    call = await _load(call_id)
    return {"type": "accepted", "call": public(call), "peers": others, "people": [await user_card(u) for u in call["participants"]]}


async def decline(user: dict, call_id: str):
    call = await _load(call_id)
    if not call or user["id"] not in call["participants"]:
        return None
    await db.team_calls.update_one({"id": call_id}, {"$addToSet": {"declined": user["id"]}})
    await send_many(call["joined"], {"type": "declined", "call_id": call_id, "user": await user_card(user["id"])})
    call = await _load(call_id)
    waiting = [u for u in call["participants"] if u not in call["joined"] and u not in call["declined"]]
    if call["status"] == "ringing" and not waiting:
        await _end(call, "declined")
    return None


async def leave(user: dict, call_id: str, reason: str = "left"):
    call = await _load(call_id)
    if not call or call["status"] == "ended":
        return None
    if call["status"] == "ringing" and user["id"] == call["caller_id"]:
        # Caller hung up (or nobody answered in time): it's a missed call for the rest.
        await _end(call, "missed" if reason == "timeout" else "cancelled")
        return None
    await db.team_calls.update_one({"id": call_id}, {"$pull": {"joined": user["id"]}})
    call = await _load(call_id)
    await send_many(call["joined"], {"type": "left", "call_id": call_id, "user_id": user["id"]})
    waiting = [u for u in call["participants"] if u not in call["joined"] and u not in call["declined"]]
    if len(call["joined"]) <= 1 and (call["status"] == "active" or not waiting):
        await _end(call, "ended")
    return None


async def _end(call: dict, outcome: str):
    ended_at = iso()
    await db.team_calls.update_one({"id": call["id"]}, {"$set": {"status": "ended", "outcome": outcome, "ended_at": ended_at, "recording_by": None}})
    await send_many(call["participants"], {"type": "ended", "call_id": call["id"], "outcome": outcome})
    try:
        await _log_to_chat({**call, "outcome": outcome, "ended_at": ended_at})
    except Exception as e:
        logger.warning(f"call log in chat failed: {e}")
    if outcome in ("missed", "cancelled") and not call.get("started_at"):
        missed = [u for u in call["participants"] if u != call["caller_id"] and u not in call.get("declined", [])]
        if missed:
            try:
                from services import inbox
                caller = await user_card(call["caller_id"])
                await inbox.notify(
                    missed, "call",
                    f"Missed {'video ' if call.get('video') else ''}call from {caller.get('name') or 'a colleague'}",
                    "Open the team chat to call back.",
                    link="chat" + (f"?thread={call['thread_id']}" if call.get("thread_id") else ""),
                    main_site_id=call["main_site_id"],
                    actor=caller,
                )
            except Exception as e:
                logger.warning(f"missed-call notice failed: {e}")


# ── In the chat: missed / declined / answered + how long, and recordings ──

def _seconds(call: dict) -> Optional[int]:
    if not (call.get("started_at") and call.get("ended_at")):
        return None
    try:
        return max(0, int((datetime.fromisoformat(call["ended_at"]) - datetime.fromisoformat(call["started_at"])).total_seconds()))
    except Exception:
        return None


def duration_label(seconds: Optional[int]) -> str:
    if seconds is None:
        return ""
    h, rest = divmod(seconds, 3600)
    m, s = divmod(rest, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"


def call_summary(call: dict) -> dict:
    """What the chat shows for a call."""
    kind = "Video call" if call.get("video") else "Audio call"
    seconds = _seconds(call)
    if call.get("started_at"):
        result, text = "answered", f"{kind} · {duration_label(seconds)}"
    elif call.get("outcome") == "declined":
        result, text = "declined", f"Declined {kind.lower()}"
    elif call.get("outcome") == "cancelled":
        result, text = "cancelled", f"Cancelled {kind.lower()}"
    else:
        result, text = "missed", f"Missed {kind.lower()}"
    return {"result": result, "text": text, "duration_seconds": seconds}


async def _thread_for(call: dict) -> Optional[str]:
    if call.get("thread_id"):
        return call["thread_id"]
    people = sorted(set(call.get("participants") or []))
    if len(people) != 2:
        return None
    t = await db.chat_threads.find_one(
        {"type": "private", "main_site_id": call.get("main_site_id"), "member_ids": {"$all": people, "$size": 2}},
        {"_id": 0, "id": 1})
    return (t or {}).get("id")


async def _log_to_chat(call: dict):
    thread_id = await _thread_for(call)
    if not thread_id:
        return
    info = call_summary(call)
    fresh = await _load(call["id"]) or call
    doc = {
        "thread_id": thread_id, "user_id": call["caller_id"], "body": info["text"], "kind": "call",
        "call": {"id": call["id"], "video": bool(call.get("video")), "result": info["result"],
                 "duration_seconds": info["duration_seconds"], "caller_id": call["caller_id"],
                 "participants": call.get("participants") or [],
                 "recordings": [{k: v for k, v in r.items() if k != "storage_path"} for r in (fresh.get("recordings") or [])]},
        "created_at": call.get("ended_at") or iso(),
    }
    existing = await db.chat_messages.find_one({"kind": "call", "call.id": call["id"]}, {"_id": 0, "id": 1})
    if existing:
        await db.chat_messages.update_one({"id": existing["id"]}, {"$set": doc})
    else:
        await db.chat_messages.insert_one({"id": str(uuid.uuid4()), **doc})


async def set_recording(user: dict, call_id: str, on: bool):
    """Everyone in the call sees that it is being recorded, and by whom."""
    call = await _load(call_id)
    if not call or user["id"] not in call["joined"] or call["status"] != "active":
        return None
    await db.team_calls.update_one({"id": call_id}, {"$set": {"recording_by": user["id"] if on else None}})
    await send_many(call["joined"], {"type": "recording", "call_id": call_id, "on": on, "by": await user_card(user["id"])})
    return None


async def add_recording(call_id: str, user: dict, storage_path: str, content_type: str, size: int, seconds: Optional[int]) -> dict:
    rec = {"id": uuid.uuid4().hex[:12], "by": user["id"], "by_name": user.get("name"), "storage_path": storage_path,
           "content_type": content_type, "size": size, "seconds": seconds, "video": content_type.startswith("video/"), "at": iso()}
    await db.team_calls.update_one({"id": call_id}, {"$push": {"recordings": rec}})
    public_rec = {k: v for k, v in rec.items() if k != "storage_path"}
    # The call may already be in the chat: add it there too.
    await db.chat_messages.update_one({"kind": "call", "call.id": call_id}, {"$push": {"call.recordings": public_rec}})
    return public_rec


async def invite(user: dict, call_id: str, user_ids: list):
    call = await _load(call_id)
    if not call or user["id"] not in call["joined"] or call["status"] == "ended":
        return None
    new = [u for u in await site_members(call["main_site_id"], user_ids) if u not in call["participants"]]
    detail = await availability_details(new, user["id"])
    skipped = [{**(await user_card(u)), **detail[u]} for u in new if not detail[u]["callable"]]
    new = [u for u in new if detail[u]["callable"]]
    if skipped:
        await _tried_to_call(user, call["main_site_id"], [p["id"] for p in skipped], call.get("thread_id"), call.get("video"))
        await send(user["id"], {"type": "unavailable", "call_id": call_id, "people": skipped, "during_call": True})
    room = MAX_PARTICIPANTS - len(call["participants"])
    new = new[: max(room, 0)]
    if not new:
        return None
    await db.team_calls.update_one({"id": call_id}, {"$addToSet": {"participants": {"$each": new}}, "$pull": {"declined": {"$in": new}}})
    call = await _load(call_id)
    site = await db.main_sites.find_one({"id": call["main_site_id"]}, {"_id": 0, "name": 1})
    people = [await user_card(u) for u in call["participants"]]
    await send_many(new, {"type": "incoming", "call": public(call), "from": await user_card(user["id"]), "people": people, "site_name": (site or {}).get("name")})
    await send_many(call["joined"], {"type": "people", "call_id": call_id, "people": people})
    return None


async def relay(user: dict, call_id: str, to: str, data: dict):
    call = await _load(call_id)
    if not call or user["id"] not in call["participants"] or to not in call["participants"]:
        return
    await send(to, {"type": "signal", "call_id": call_id, "from": user["id"], "data": data})


async def broadcast_state(user: dict, call_id: str, state: dict):
    """Mute / camera state, so tiles can show it."""
    call = await _load(call_id)
    if not call or user["id"] not in call["joined"]:
        return
    await send_many(call["joined"], {"type": "state", "call_id": call_id, "user_id": user["id"], "state": state}, skip=user["id"])


async def drop_user(user: dict):
    """Socket closed for good: leave any call this user is still in."""
    if _sockets.get(user["id"]):
        return  # another tab is still connected
    calls = await db.team_calls.find({"status": {"$in": ["ringing", "active"]}, "joined": user["id"]}, {"_id": 0, "id": 1}).to_list(10)
    for c in calls:
        await leave(user, c["id"], "disconnected")


async def history(user_id: str, main_site_id: str, limit: int = 30) -> list:
    rows = await db.team_calls.find(
        {"main_site_id": main_site_id, "participants": user_id}, {"_id": 0}
    ).sort("created_at", -1).to_list(limit)
    cache: Dict[str, dict] = {}
    out = []
    for c in rows:
        for uid in c["participants"]:
            if uid not in cache:
                cache[uid] = await user_card(uid)
        start_at = c.get("started_at")
        end_at = c.get("ended_at")
        seconds = None
        if start_at and end_at:
            try:
                seconds = int((datetime.fromisoformat(end_at) - datetime.fromisoformat(start_at)).total_seconds())
            except Exception:
                seconds = None
        out.append({
            **public(c),
            "outcome": c.get("outcome"),
            "ended_at": end_at,
            "duration_seconds": seconds,
            "people": [cache[u] for u in c["participants"]],
            "outgoing": c["caller_id"] == user_id,
        })
    return out
