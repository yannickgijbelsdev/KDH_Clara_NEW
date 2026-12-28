"""Clara ↔ Noxdock (Koodh Support's platform).

* /api/noxdock/status        — is Koodh Support via Noxdock on, and the widget address
* /api/noxdock/widget-token  — a short-lived token for the chat/call widget (iframe)
* /api/noxdock/start         — where staff sign in (public; the sign-in page sends them there)
* /api/noxdock/login         — and where they come back, signed in on their own account
* /api/noxdock/files/{id}    — attachments of your own Noxdock tickets (proxied)
* /api/noxdock/sso           — a Koodh Support agent arrives from a Noxdock ticket: a separate
                               "<name> (Koodh Support)" account, admin on that one site only,
                               for as long as Noxdock says the grant is active
* /api/noxdock/migrate       — one-time: move Clara's old tickets, support staff and announcements
"""
import hashlib
import logging
import secrets
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse

from database import db
from services import noxdock as NX
from services.auth import get_current_user, hash_password, validate_query_token

logger = logging.getLogger(__name__)
noxdock_router = APIRouter(prefix="/noxdock", tags=["Noxdock"])


async def site_of(request: Request, user: dict) -> Optional[dict]:
    """The site the person is working in (X-Main-Site-ID), only if they belong to it."""
    sid = request.headers.get("X-Main-Site-ID") or ""
    if not sid:
        return None
    if not (user.get("is_network_admin") or user.get("is_system_admin")):
        if not await db.main_site_users.find_one({"user_id": user["id"], "main_site_id": sid}, {"_id": 1}):
            return None
    return await db.main_sites.find_one({"id": sid}, {"_id": 0, "id": 1, "name": 1, "slug": 1})


@noxdock_router.get("/status")
async def status(current_user: dict = Depends(get_current_user)):
    url, _ = NX.config()
    return {"enabled": NX.enabled(), "widget_url": f"{url}/widget" if NX.enabled() else None,
            "linked": bool(NX.enabled() and current_user.get("noxdock_linked"))}


@noxdock_router.get("/start")
async def start():
    """For the sign-in page, before anybody is signed in: the page in Noxdock where staff sign in for Clara."""
    url, _ = NX.config()
    return {"enabled": NX.enabled(), "url": f"{url}/open/clara" if NX.enabled() else None}


@noxdock_router.get("/queue")
async def queue_bar(current_user: dict = Depends(get_current_user)):
    """The Koodh Support Queue bar for an account linked to a Noxdock colleague (from Noxdock, signed)."""
    if not NX.enabled() or not current_user.get("noxdock_linked"):
        return {"linked": False}
    try:
        return await NX.signed("POST", "/api/integrations/queue", {"email": current_user.get("email", "")}, timeout=8)
    except Exception:  # noqa: BLE001 — Noxdock not reachable: no bar for now
        return {"linked": True, "unreachable": True}


@noxdock_router.get("/widget-token")
async def widget_token(request: Request, page_url: str = "", current_user: dict = Depends(get_current_user)):
    if not NX.enabled():
        raise HTTPException(status_code=404, detail="Koodh Support via Noxdock is not set up")
    site = await site_of(request, current_user)
    return {"token": NX.customer_token(current_user, site, page_url), "expires_in": NX.TOKEN_MINUTES * 60}


@noxdock_router.get("/files/{file_id}")
async def file(file_id: str, request: Request, auth: Optional[str] = Query(None)):
    """An attachment of one of your own Noxdock tickets (?auth= for <img>/<video> tags)."""
    header = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    viewer = await validate_query_token(auth or header)
    if not NX.enabled() or not file_id.isalnum() or len(file_id) > 40:
        raise HTTPException(status_code=404, detail="File not found")
    r = await NX.as_customer(viewer, None, "GET", f"/files/{file_id}", raw=True)
    return Response(r.content, media_type=r.headers.get("content-type", "application/octet-stream"),
                    headers={"X-Content-Type-Options": "nosniff", "Cache-Control": "private, max-age=3600"})


# ── support rights: an agent arrives from a Noxdock ticket ─────────────────
def support_email(staff_email: str) -> str:
    return f"koodh-support-{hashlib.sha256(staff_email.lower().encode()).hexdigest()[:10]}@noxdock.invalid"


@noxdock_router.get("/sso")
async def sso(token: str, request: Request):
    from services.inbox import notify
    from services.security.session_cookies import create_session, set_session_cookie

    if not NX.enabled():
        raise HTTPException(status_code=404, detail="Koodh Support via Noxdock is not set up")
    claims = NX.read_sso(token)
    grant_id = str(claims["grant_id"])
    if not await NX.grant_active(grant_id, force=True):
        raise HTTPException(status_code=403, detail="These support rights have ended — the ticket is closed or the rights were taken away")
    staff = claims.get("staff") or {}
    tenant = claims.get("tenant") or {}
    ticket = claims.get("ticket") or {}
    site = await db.main_sites.find_one({"id": tenant.get("id")}, {"_id": 0, "id": 1, "name": 1, "slug": 1}) if tenant.get("id") else None
    if not site:
        raise HTTPException(status_code=404, detail="This ticket is not about a Clara site")

    # One separate account per Koodh Support colleague: never their own Clara account, never a network admin.
    team = await db.teams.find_one({}, {"_id": 0, "id": 1})
    email = support_email(str(staff.get("email", "")))
    name = f"{staff.get('name') or 'Koodh Support'} (Koodh Support)"
    user = await db.users.find_one({"email": email}, {"_id": 0})
    if not user:
        user = {"id": str(uuid.uuid4()), "email": email, "name": name, "role": "viewer", "is_noxdock_support": True,
                "password_hash": hash_password(secrets.token_urlsafe(32)), "is_network_admin": False, "is_system_admin": False,
                "team_id": (team or {}).get("id", ""),
                "created_at": datetime.now(timezone.utc).isoformat()}
        await db.users.insert_one(dict(user))
    else:
        await db.users.update_one({"id": user["id"]}, {"$set": {"name": name, "is_blocked": False}})
    # Admin on this one site, tied to the grant (removed when the grant ends).
    await db.main_site_users.update_one({"user_id": user["id"], "main_site_id": site["id"]},
                                        {"$set": {"user_id": user["id"], "main_site_id": site["id"], "role": "admin", "noxdock_grant": grant_id,
                                                  "added_at": datetime.now(timezone.utc).isoformat()}}, upsert=True)
    session = await create_session(request, user, (team or {}).get("id", ""), "noxdock")
    await db.sessions.update_one({"id": session["id"]}, {"$set": {"noxdock_grant": grant_id, "noxdock_site": site["id"],
                                                                 "expires_at": (datetime.now(timezone.utc) + timedelta(hours=8)).isoformat()}})
    session["expires_at"] = (datetime.now(timezone.utc) + timedelta(hours=8)).isoformat()

    # The site's admins see that Koodh Support is working on their site.
    admins = [r["user_id"] async for r in db.main_site_users.find({"main_site_id": site["id"], "role": "admin", "noxdock_grant": {"$exists": False}}, {"_id": 0, "user_id": 1})]
    try:
        await notify(admins, "support", f"Koodh Support is working on {site['name']}",
                     f"{staff.get('name', 'A colleague')} has admin rights on this site for ticket #{ticket.get('subject', '')[:80]}, until the ticket is closed.",
                     main_site_id=site["id"])
    except Exception:  # noqa: BLE001
        pass
    from services.audit import log_action
    try:
        await log_action(action="Koodh Support signed in via Noxdock", category="auth", user_id=user["id"], user_name=name,
                              user_email=email, team_id=(team or {}).get("id", ""), details={"grant": grant_id, "site": site["id"], "staff": staff.get("email")})
    except Exception:  # noqa: BLE001
        pass
    await NX.report(grant_id, "signed_in", f"site {site['name']}")
    resp = RedirectResponse(url=f"/?site={site.get('slug') or site['id']}", status_code=303)
    set_session_cookie(resp, session)
    return resp


@noxdock_router.get("/login")
async def login_from_noxdock(token: str, request: Request):
    """Sign in on your own Clara account with your Noxdock login (Noxdock's app menu, or sent there by Clara's sign-in page). Only for Clara accounts that a
    Noxdock colleague is linked to (noxdock_linked), never support accounts or blocked ones; each link works once."""
    import re as _re
    from pymongo.errors import DuplicateKeyError
    from services.security.session_cookies import create_session, set_session_cookie
    if not NX.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    claims = NX.read_login(token)
    await db.noxdock_logins.create_index("jti", unique=True)
    try:
        await db.noxdock_logins.insert_one({"jti": str(claims["jti"]), "email": str(claims["email"]).lower(), "at": datetime.now(timezone.utc).isoformat()})
    except DuplicateKeyError:
        raise HTTPException(status_code=401, detail="This sign-in link was already used — open Clara again from Noxdock")
    email = str(claims["email"]).strip().lower()
    user = await db.users.find_one({"email": {"$regex": f"^{_re.escape(email)}$", "$options": "i"}, "noxdock_linked": True,
                                    "is_noxdock_support": {"$ne": True}}, {"_id": 0})
    if not user or user.get("is_blocked") or user.get("is_active") is False:
        raise HTTPException(status_code=403, detail="Your Noxdock account isn't linked to an active Clara account")
    team_id = user.get("team_id") or ((await db.teams.find_one({}, {"_id": 0, "id": 1})) or {}).get("id", "")
    session = await create_session(request, user, team_id, NX.VIA_NOXDOCK)
    await NX.close_other_ways(user)
    from services.audit import log_action
    try:
        await log_action(action="Signed in with Noxdock", category="auth", user_id=user["id"], user_name=user.get("name", ""),
                         user_email=user.get("email", ""), team_id=team_id, details={"staff": claims.get("sub")})
    except Exception:  # noqa: BLE001
        pass
    resp = RedirectResponse(url=NX.safe_next(claims.get("next")), status_code=303)
    set_session_cookie(resp, session)
    remember_staff_browser(resp, request)
    return resp


def remember_staff_browser(resp: Response, request: Request) -> None:
    """Not a secret and no right to anything: it only tells the sign-in pages of all Koodh apps that a colleague
    uses this browser, so they go to Noxdock by themselves."""
    host = (request.headers.get("x-forwarded-host") or request.url.hostname or "").split(",")[0].strip().split(":")[0].lower()
    if host.endswith(".koodh.com"):
        resp.set_cookie("koodh_staff", "1", max_age=180 * 86400, domain=".koodh.com", secure=True, samesite="lax", path="/")


async def unlink(user_id: str) -> None:
    """No longer a Noxdock colleague's account: sessions made with a Noxdock sign-in end as well."""
    await db.users.update_one({"id": user_id}, {"$unset": {"noxdock_linked": ""}, "$set": {"dev_mode_access": False}})
    await db.sessions.update_many({"user_id": user_id, "auth_method": NX.VIA_NOXDOCK, "active": True},
                                  {"$set": {"active": False, "ended_at": datetime.now(timezone.utc).isoformat(), "end_reason": "No longer linked in Noxdock"}})


async def staff_accounts(emails) -> list:
    """Which of these colleagues have a network admin or Koodh Support account here with the same address."""
    import re as _re
    out = []
    for email in {str(e).strip().lower() for e in (emails if isinstance(emails, list) else [])[:200]}:
        if "@" in email and len(email) <= 254:
            u = await db.users.find_one({"email": {"$regex": f"^{_re.escape(email)}$", "$options": "i"}, "is_noxdock_support": {"$ne": True},
                                         "is_blocked": {"$ne": True}}, {"_id": 0, **{f: 1 for f in NX.STAFF_FLAGS}})
            if NX.is_staff(u):
                out.append(email)
    return sorted(out)


async def end_if_revoked(session: dict, user: dict) -> bool:
    """Called for every request of a Noxdock session. True = the rights ended (and are cleaned up)."""
    grant = session.get("noxdock_grant")
    if not grant or await NX.grant_active(grant):
        return False
    await db.sessions.update_many({"noxdock_grant": grant, "active": True},
                                  {"$set": {"active": False, "ended_at": datetime.now(timezone.utc).isoformat(), "end_reason": "Noxdock grant ended"}})
    await db.main_site_users.delete_many({"noxdock_grant": grant})
    return True


# ── one-time move of Clara's old support data ──────────────────────────────
@noxdock_router.post("/migrate")
async def migrate(current_user: dict = Depends(get_current_user)):
    if not current_user.get("is_system_admin"):
        raise HTTPException(status_code=403, detail="System admins only")
    if not NX.enabled():
        raise HTTPException(status_code=400, detail="Set NOXDOCK_URL and NOXDOCK_SECRET first")
    tickets = await db.support_tickets.find({}, {"_id": 0}).to_list(20000)
    for t in tickets:
        # tickets that came in from Clara Campaigns through the old bridge belong to Campaigns in Noxdock
        if str(t.get("user_id", "")).startswith("campaigns:"):
            t["user_id"] = t["user_id"][len("campaigns:"):]
            t["platform"], t["platform_name"] = "campaigns", "Clara Campaigns"
            t["tenant_name"] = str(t.get("site_name") or "").split(" · ", 1)[-1] if " · " in str(t.get("site_name") or "") else ""
            t["site_name"] = t["tenant_name"]
        if t.get("diagnostics"):
            t["diagnostics"] = {"summary": (t["diagnostics"] or {}).get("summary"), "environment": (t["diagnostics"] or {}).get("environment")}
    staff = await db.users.find({"is_support_staff": True}, {"_id": 0, "email": 1, "name": 1}).to_list(200)
    ann = await db.announcements.find({}, {"_id": 0}).to_list(500)
    for a in ann:
        a.setdefault("text", a.get("body", ""))
    out = {"tickets": 0, "staff": 0, "announcements": 0}
    for i in range(0, max(len(tickets), 1), 200):   # in batches, so no single request gets huge
        res = await NX.signed("POST", "/api/integrations/import", {"tickets": tickets[i:i + 200], "staff": staff if i == 0 else [],
                                                                  "announcements": ann if i == 0 else []}, timeout=120)
        for k in out:
            out[k] += res.get("added", {}).get(k, 0)
    await db.settings.update_one({"_id": "noxdock"}, {"$set": {"migrated_at": datetime.now(timezone.utc).isoformat(), "migrated_by": current_user["id"], "result": out}}, upsert=True)
    logger.info(f"[noxdock] migrated by {current_user.get('email')}: {out}")
    return {"moved": out}


# ── Your Noxdock account in Clara: status (with focus) and dev mode follow Noxdock ─────────────
@noxdock_router.post("/sync")
async def sync_from_noxdock(request: Request):
    """Noxdock sends the Koodh Support colleagues linked to a Clara account: their status and dev mode.
    Signed with NOXDOCK_SECRET; nothing here reports back to Noxdock (no loops)."""
    import json as _json
    import re as _re
    from services import inbox as inbox_svc
    if not NX.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    body = await request.body()
    if len(body) > 200_000 or not NX.verify_from_noxdock(request.headers.get("authorization", ""), "POST", request.url.path, body):
        raise HTTPException(status_code=401, detail="Invalid signature")
    try:
        data = _json.loads(body or b"{}")
        rows = list(data.get("staff") or [])[:500]
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Bad body")
    seen, applied, skipped = set(), 0, []
    for row in rows:
        email = str(row.get("email") or "").strip().lower()
        if not email or len(email) > 254:
            continue
        user = await db.users.find_one({"email": {"$regex": f"^{_re.escape(email)}$", "$options": "i"}, "is_noxdock_support": {"$ne": True}},
                                       {"_id": 0, "id": 1, "is_network_admin": 1, "is_system_admin": 1, "noxdock_avatar_hash": 1})
        if not user:
            skipped.append(email)
            continue
        if not row.get("linked"):
            await unlink(user["id"])
            continue
        seen.add(user["id"])
        # dev mode stays for network admins only, as it always was in Clara
        dev = bool(row.get("dev_mode")) and bool(user.get("is_network_admin") or user.get("is_system_admin"))
        await db.users.update_one({"id": user["id"]}, {"$set": {"noxdock_linked": True, "dev_mode_access": dev}})
        if (row.get("avatar_hash") or None) != (user.get("noxdock_avatar_hash") or None):
            photo_later(user["id"], email, row.get("avatar_hash"))
        status = row.get("status")
        if status in inbox_svc.STATUSES:
            if status == "focus":
                cur = await inbox_svc.get_focus(user["id"])
                await inbox_svc.set_focus(user["id"], cur.get("allow_people") or [], cur.get("allow_kinds") or [], row.get("focus_until"))
            else:
                await inbox_svc.set_status(user["id"], status)
        applied += 1
    if data.get("full"):
        # linked before, not in the list anymore: no longer linked
        async for u in db.users.find({"noxdock_linked": True, "id": {"$nin": list(seen)}}, {"_id": 0, "id": 1}):
            await unlink(u["id"])
    return {"ok": True, "applied": applied, "unknown": skipped[:20], "found": await staff_accounts(data.get("lookup"))}


def photo_later(user_id: str, email: str, digest):
    """The profile photo changed in Noxdock: fetch it and store it as this account's Clara photo (on every site).
    Older photos stay in storage (nothing is deleted)."""
    import asyncio
    asyncio.get_event_loop().create_task(store_photo(user_id, email, digest))


async def store_photo(user_id: str, email: str, digest):
    """Fetch the photo from Noxdock and make it this account's Clara photo."""
    import base64
    try:
        if not digest:
            await db.users.update_one({"id": user_id, "noxdock_avatar_hash": {"$exists": True}},
                                      {"$unset": {"avatar": "", "avatar_url": "", "noxdock_avatar_hash": ""}})
            return
        got = (await NX.signed("POST", "/api/integrations/avatar", {"email": email, "size": 512}, timeout=20)).get("avatar")
        if not got:
            return
        from services.s3_storage import is_s3_configured, upload_file_to_s3
        if not is_s3_configured():
            return
        data, ctype = base64.b64decode(got["data"]), got["type"]
        u = await db.users.find_one({"id": user_id}, {"_id": 0, "team_id": 1, "main_site_id": 1}) or {}
        ext = ".png" if ctype == "image/png" else ".jpg"
        key = f"avatars/{u.get('team_id') or u.get('main_site_id') or 'shared'}/{user_id}_{uuid.uuid4().hex[:8]}{ext}"
        res = await upload_file_to_s3(data, key, ctype)
        avatar = {"file_key": key, "s3_url": res["url"], "filename": f"noxdock{ext}", "mime_type": ctype, "size": len(data)}
        await db.users.update_one({"id": user_id}, {"$set": {"avatar": avatar, "avatar_url": res["url"], "noxdock_avatar_hash": got.get("hash") or digest}})
    except Exception as e:  # noqa: BLE001 — the old photo simply stays
        logging.getLogger("noxdock").warning(f"photo from Noxdock not stored: {e}")


@noxdock_router.post("/accounts")
async def accounts_for_noxdock(request: Request):
    """Signed by Noxdock: which Clara accounts belong to these e-mail addresses (Odoo contacts of one customer),
    and on which sites they work — so Noxdock links the customer's people, sites and tickets together.
    Names, e-mail addresses, sites and roles only; never passwords, tokens or content."""
    import json as _json
    import re as _re
    if not NX.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    body = await request.body()
    if len(body) > 100_000 or not NX.verify_from_noxdock(request.headers.get("authorization", ""), "POST", request.url.path, body):
        raise HTTPException(status_code=401, detail="Invalid signature")
    try:
        emails = sorted({str(e).strip().lower() for e in (_json.loads(body or b"{}").get("emails") or []) if "@" in str(e)})[:500]
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Bad body")
    out = []
    for email in emails:
        if len(email) > 254:
            continue
        user = await db.users.find_one({"email": {"$regex": f"^{_re.escape(email)}$", "$options": "i"}, "is_noxdock_support": {"$ne": True}},
                                       {"_id": 0, "id": 1, "name": 1, "email": 1, "is_active": 1})
        if not user:
            continue
        links = await db.main_site_users.find({"user_id": user["id"]}, {"_id": 0, "main_site_id": 1, "role": 1}).to_list(200)
        sites = {s["id"]: s for s in await db.main_sites.find({"id": {"$in": [l["main_site_id"] for l in links]}},
                                                               {"_id": 0, "id": 1, "name": 1}).to_list(200)}
        out.append({"email": email, "name": user.get("name") or "", "active": user.get("is_active", True) is not False,
                    "tenants": [{"tenant_id": l["main_site_id"], "tenant_name": (sites.get(l["main_site_id"]) or {}).get("name", ""),
                                 "role": l.get("role") or ""} for l in links if l["main_site_id"] in sites]})
    return {"platform": "clara", "accounts": out}



@noxdock_router.post("/tenants")
async def tenants_for_noxdock(request: Request):
    """Signed by Noxdock: Clara's environments (main sites), to link a Noxdock customer to one.
    Id, name and slug only."""
    import json as _json
    import re as _re
    if not NX.enabled():
        raise HTTPException(status_code=404, detail="Noxdock is not set up")
    body = await request.body()
    if len(body) > 10_000 or not NX.verify_from_noxdock(request.headers.get("authorization", ""), "POST", request.url.path, body):
        raise HTTPException(status_code=401, detail="Invalid signature")
    try:
        q = str(_json.loads(body or b"{}").get("q") or "").strip()[:80]
    except (ValueError, AttributeError):
        raise HTTPException(status_code=400, detail="Bad body")
    filt = {"$or": [{"name": {"$regex": _re.escape(q), "$options": "i"}}, {"slug": {"$regex": _re.escape(q), "$options": "i"}}]} if q else {}
    sites = await db.main_sites.find(filt, {"_id": 0, "id": 1, "name": 1, "slug": 1}).sort("name", 1).to_list(300)
    return {"platform": "clara", "tenants": [{"tenant_id": s["id"], "tenant_name": s.get("name") or s.get("slug") or s["id"], "detail": s.get("slug") or ""}
                                              for s in sites]}
