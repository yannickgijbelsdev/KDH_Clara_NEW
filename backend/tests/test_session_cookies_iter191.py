# Secure HttpOnly session cookies: login cookie, refresh CSRF, idle/absolute expiry, logout, legacy tokens, impersonation
import os
import time
import uuid
import subprocess
from datetime import datetime, timezone, timedelta

import jwt
import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/frontend/.env')
load_dotenv('/app/backend/.env')
BASE_URL = os.environ.get('REACT_APP_BACKEND_URL').rstrip('/')
ADMIN_EMAIL = os.environ.get("TEST_ADMIN_EMAIL", "")
ADMIN_PW = os.environ.get("TEST_ADMIN_PASSWORD", "")
MAIN_SITE_ID = "63154708-3320-444c-932d-aa3642b5090c"
TARGET_USER = "6102f41f-3306-4449-bae6-28f64f97d916"
XRW = {"X-Requested-With": "XMLHttpRequest"}

mdb = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
JWT_SECRET = os.environ.get('JWT_SECRET')
_last_code = {"v": None}
created_sessions = []


def totp():
    while True:
        code = subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", ADMIN_EMAIL]).decode().strip()
        if code != _last_code["v"]:
            _last_code["v"] = code
            return code
        time.sleep(3)


def login():
    s = requests.Session()
    r = s.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW, "totp_code": totp()})
    assert r.status_code == 200, r.text
    return s, r


@pytest.fixture(scope="module")
def main():
    s, r = login()
    return s, r


# --- Login sets cookie + short access token
def test_login_cookie_and_token(main):
    s, r = main
    sc = r.headers.get("set-cookie", "")
    print("SET-COOKIE:", sc)
    assert "clara_session=" in sc
    low = sc.lower()
    assert "httponly" in low and "secure" in low and "path=/api/auth" in low
    d = r.json()
    p = jwt.decode(d["token"], options={"verify_signature": False})
    assert p["type"] == "access" and p.get("session_id")
    assert 13 * 60 <= p["exp"] - time.time() <= 15 * 60 + 5
    assert 11.9 * 3600 <= d["session_expires_at"] - time.time() <= 12 * 3600 + 5
    me = s.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {d['token']}"})
    assert me.status_code == 200 and me.json()["email"] == ADMIN_EMAIL


# --- Refresh CSRF checks
def test_refresh_ok(main):
    s, _ = main
    r = s.post(f"{BASE_URL}/api/auth/refresh", headers=XRW)
    assert r.status_code == 200, r.text
    assert r.json()["token"] and r.json()["impersonating"] is False


def test_refresh_no_header_403(main):
    s, _ = main
    assert s.post(f"{BASE_URL}/api/auth/refresh").status_code == 403


def test_refresh_evil_origin_403(main):
    s, _ = main
    assert s.post(f"{BASE_URL}/api/auth/refresh", headers={**XRW, "Origin": "https://evil.com"}).status_code == 403


def test_refresh_no_cookie_401():
    assert requests.post(f"{BASE_URL}/api/auth/refresh", headers=XRW).status_code == 401


# --- Idle + absolute expiry using self-created sessions
def _forged_session(**over):
    admin = mdb.users.find_one({"email": ADMIN_EMAIL}, {"id": 1})
    now = datetime.now(timezone.utc)
    sid = str(uuid.uuid4())
    doc = {"id": sid, "user_id": admin["id"], "user_name": "TEST_", "user_email": ADMIN_EMAIL, "ip": "1.1.1.1",
           "user_agent": "TEST_pytest", "started_at": now.isoformat(), "last_active": now.isoformat(),
           "expires_at": (now + timedelta(hours=12)).isoformat(), "active": True, "team_id": None,
           "auth_method": "TEST_"}
    doc.update(over)
    mdb.sessions.insert_one(dict(doc))
    created_sessions.append(sid)
    cookie = jwt.encode({"type": "refresh", "session_id": sid, "user_id": admin["id"],
                         "exp": (now + timedelta(hours=12)).timestamp()}, JWT_SECRET, algorithm="HS256")
    return sid, cookie


def test_refresh_with_forged_fresh_session_ok():
    sid, cookie = _forged_session()
    r = requests.post(f"{BASE_URL}/api/auth/refresh", headers={**XRW, "Cookie": f"clara_session={cookie}"})
    assert r.status_code == 200, r.text


def test_idle_timeout():
    old = (datetime.now(timezone.utc) - timedelta(minutes=61)).isoformat()
    sid, cookie = _forged_session(last_active=old)
    r = requests.post(f"{BASE_URL}/api/auth/refresh", headers={**XRW, "Cookie": f"clara_session={cookie}"})
    assert r.status_code == 401 and "SESSION_IDLE" in r.json()["detail"]
    doc = mdb.sessions.find_one({"id": sid})
    assert doc["active"] is False and doc["end_reason"] == "idle_timeout"


def test_absolute_expiry():
    past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    sid, cookie = _forged_session(expires_at=past)
    r = requests.post(f"{BASE_URL}/api/auth/refresh", headers={**XRW, "Cookie": f"clara_session={cookie}"})
    assert r.status_code == 401


# --- Legacy / forged tokens
def test_legacy_tokens_rejected():
    admin = mdb.users.find_one({"email": ADMIN_EMAIL}, {"id": 1})
    exp = time.time() + 3600
    for payload in ({"user_id": admin["id"], "exp": exp},
                    {"user_id": admin["id"], "exp": exp, "session_id": "x"} ,
                    {"user_id": admin["id"], "exp": exp, "type": "access"},
                    {"user_id": admin["id"], "exp": exp, "type": "refresh", "session_id": "x"},
                    {"user_id": admin["id"], "exp": exp, "type": "purpose", "purpose": "2fa"}):
        tok = jwt.encode(payload, JWT_SECRET, algorithm="HS256")
        r = requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {tok}"})
        assert r.status_code == 401, (payload, r.status_code)


def test_2fa_temp_token_rejected():
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW})
    assert r.status_code == 200 and r.json()["requires_2fa"] is True
    tmp = r.json()["temp_token"]
    assert requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {tmp}"}).status_code == 401


# --- Impersonation
def test_impersonation_flow(main):
    s, _ = main
    tok = s.post(f"{BASE_URL}/api/auth/refresh", headers=XRW).json()["token"]
    h = {"Authorization": f"Bearer {tok}"}
    # exit-impersonation with non-impersonation token -> 400
    r = s.post(f"{BASE_URL}/api/admin/exit-impersonation", headers=h)
    assert r.status_code == 400, r.text
    r = s.post(f"{BASE_URL}/api/admin/switch-user/{TARGET_USER}", headers={**h, "X-Main-Site-ID": MAIN_SITE_ID})
    assert r.status_code == 200, r.text
    imp_tok = r.json()["token"]
    assert jwt.decode(imp_tok, options={"verify_signature": False})["user_id"] == TARGET_USER
    rr = s.post(f"{BASE_URL}/api/auth/refresh", headers=XRW).json()
    assert rr["impersonating"] is True
    p = jwt.decode(rr["token"], options={"verify_signature": False})
    assert p["user_id"] == TARGET_USER and p.get("impersonated_by")
    me = s.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {rr['token']}"})
    assert me.status_code == 200 and me.json()["id"] == TARGET_USER
    ex = s.post(f"{BASE_URL}/api/admin/exit-impersonation", headers={"Authorization": f"Bearer {rr['token']}"})
    assert ex.status_code == 200 and ex.json()["user"]["email"] == ADMIN_EMAIL
    rr2 = s.post(f"{BASE_URL}/api/auth/refresh", headers=XRW).json()
    assert rr2["impersonating"] is False
    assert jwt.decode(rr2["token"], options={"verify_signature": False})["user_id"] != TARGET_USER


# --- Logout ends session (separate login)
def test_logout_ends_session():
    s, r = login()
    tok = r.json()["token"]
    sid = jwt.decode(tok, options={"verify_signature": False})["session_id"]
    cookie_val = s.cookies.get("clara_session")
    t0 = datetime.now(timezone.utc).isoformat()
    lo = s.post(f"{BASE_URL}/api/auth/logout", headers={**XRW, "Authorization": f"Bearer {tok}"})
    assert lo.status_code == 200
    assert requests.get(f"{BASE_URL}/api/auth/me", headers={"Authorization": f"Bearer {tok}"}).status_code == 401
    # even if the cookie were still held, the session is ended
    doc = mdb.sessions.find_one({"id": sid})
    assert doc["active"] is False and doc["end_reason"] == "logout"
    rr = requests.post(f"{BASE_URL}/api/auth/refresh", headers={**XRW, "Cookie": f"clara_session={cookie_val}"})
    assert rr.status_code == 401
    print("Logout set-cookie:", lo.headers.get("set-cookie"))
    time.sleep(1)
    log = mdb.audit_logs.find_one({"action": "Logout", "user_email": ADMIN_EMAIL}, sort=[("_id", -1)])
    assert log is not None, "no Logout audit entry"
    print("audit:", {k: log.get(k) for k in ("action", "timestamp", "created_at", "ip_address")})


def test_zz_cleanup():
    if created_sessions:
        mdb.sessions.delete_many({"id": {"$in": created_sessions}, "auth_method": "TEST_"})
