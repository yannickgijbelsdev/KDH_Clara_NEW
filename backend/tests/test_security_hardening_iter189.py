# Security hardening (iteration 189): 2FA temp token, TOTP replay, geo allow-list, geo exceptions,
# per-server geo policy, security report, audit trail, logout per session, malware upload scan,
# XFF anti-spoofing, registration lock, 2FA skip/disable, forgot-password rate limit.
import io
import os
import struct
import subprocess
import time
import zlib
from datetime import datetime, timezone, timedelta

import pytest
import requests

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("REACT_APP_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().rstrip("/")

ADMIN = (os.environ.get("TEST_ADMIN_EMAIL", ""), os.environ.get("TEST_ADMIN_PASSWORD", ""))
YANNICK = ("yannick.gijbels@koodh.com", "test")
TEST_SITE = "d5de0ecc-a04b-43fe-badf-0002c3ed9293"
MEDIA_SITE = "63154708-3320-444c-932d-aa3642b5090c"
YANNICK_ID = "6102f41f-3306-4449-bae6-28f64f97d916"

_used_codes = {}


def totp(email):
    return subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", email]).decode().strip()


def fresh_code(email):
    """Return a TOTP code not used yet by this test run (waits for the next window if needed)."""
    from pymongo import MongoClient
    env = dict(l.strip().split("=", 1) for l in open("/app/backend/.env") if "=" in l)
    db = MongoClient(env["MONGO_URL"].strip('"'))[env["DB_NAME"].strip('"')]
    for _ in range(40):
        # step-based replay protection (iter190): wait for a step newer than users.totp_last_step
        last = (db.users.find_one({"email": email}, {"totp_last_step": 1}) or {}).get("totp_last_step", -1)
        if int(time.time()) // 30 <= last:
            time.sleep(2)
            continue
        c = totp(email)
        if c != _used_codes.get(email):
            _used_codes[email] = c
            return c
        time.sleep(2)
    raise RuntimeError("no fresh totp")


def do_login(email, pw):
    code = fresh_code(email)
    r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": pw, "totp_code": code})
    return r, code


@pytest.fixture(scope="module")
def admin_login():
    r, code = do_login(*ADMIN)
    assert r.status_code == 200, r.text
    return {"token": r.json()["token"], "code": code}


@pytest.fixture(scope="module")
def admin_h(admin_login):
    return {"Authorization": f"Bearer {admin_login['token']}"}


# ---- 2FA / login ----
class TestLogin2FA:
    def test_login_without_totp_returns_temp_token_rejected(self):
        r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN[0], "password": ADMIN[1]})
        assert r.status_code == 200, r.text
        d = r.json()
        assert d["requires_2fa"] is True and d["token"] is None and d["temp_token"]
        r2 = requests.get(f"{BASE_URL}/api/main-sites", headers={"Authorization": f"Bearer {d['temp_token']}"})
        assert r2.status_code == 401, r2.text

    def test_totp_replay_rejected(self, admin_login):
        r = requests.post(f"{BASE_URL}/api/auth/login",
                          json={"email": ADMIN[0], "password": ADMIN[1], "totp_code": admin_login["code"]})
        assert r.status_code == 401, r.text
        assert "Invalid 2FA code" in r.text

    def test_unknown_email_geo_blocked(self):
        r = requests.post(f"{BASE_URL}/api/auth/login", json={"email": "nobody@x.com", "password": "whatever"})
        assert r.status_code == 403, r.text
        assert r.json()["detail"].startswith("GEO_BLOCKED")

    def test_register_disabled(self):
        r = requests.post(f"{BASE_URL}/api/auth/register",
                          json={"email": "TEST_reg@example.com", "password": "Str0ng!Pass123", "name": "TEST"})
        assert r.status_code == 403, r.text

    def test_2fa_skip_and_disable(self, admin_h):
        r = requests.post(f"{BASE_URL}/api/auth/2fa/skip", headers=admin_h)
        assert r.status_code == 400, r.text
        r = requests.post(f"{BASE_URL}/api/auth/2fa/disable", headers=admin_h, json={"code": "000000", "password": ADMIN[1]})
        assert r.status_code == 400, r.text


# ---- XFF anti spoofing ----
class TestXFF:
    def test_xff_spoof_ignored(self):
        r = requests.get(f"{BASE_URL}/api/security-center/connection", headers={"X-Forwarded-For": "81.82.0.1"})
        assert r.status_code == 200
        d = r.json()
        print(d)
        assert d["ip"] != "81.82.0.1"
        assert d["country_code"] != "BE"


# ---- geo exceptions ----
class TestGeoExceptions:
    def test_crud(self, admin_h):
        r = requests.get(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h)
        assert r.status_code == 200
        assert any(e["reason"].startswith("Geautomatiseerde") for e in r.json()["exceptions"])
        ends = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
        r = requests.post(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h,
                          json={"user_id": YANNICK_ID, "countries": ["es"], "ends_at": ends, "reason": "TEST_iter189"})
        assert r.status_code == 200, r.text
        doc = r.json()
        assert doc["countries"] == ["ES"] and doc["user_email"] == YANNICK[0]
        lst = requests.get(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h).json()["exceptions"]
        assert any(e["id"] == doc["id"] for e in lst)
        r = requests.delete(f"{BASE_URL}/api/security-center/geo-exceptions/{doc['id']}", headers=admin_h)
        assert r.status_code == 200
        lst = requests.get(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h).json()["exceptions"]
        assert not any(e["id"] == doc["id"] for e in lst)
        # US exceptions remain
        assert sum(1 for e in lst if "US" in e["countries"]) >= 2

    def test_validation(self, admin_h):
        future = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
        r = requests.post(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h,
                          json={"user_id": YANNICK_ID, "countries": ["ESP"], "ends_at": future})
        assert r.status_code == 422
        past = (datetime.now(timezone.utc) - timedelta(days=1)).isoformat()
        r = requests.post(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h,
                          json={"user_id": YANNICK_ID, "countries": ["ES"], "ends_at": past})
        assert r.status_code == 400
        far = (datetime.now(timezone.utc) + timedelta(days=95)).isoformat()
        r = requests.post(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h,
                          json={"user_id": YANNICK_ID, "countries": ["ES"], "ends_at": far})
        assert r.status_code == 400
        r = requests.post(f"{BASE_URL}/api/security-center/geo-exceptions", headers=admin_h,
                          json={"user_id": "nope", "countries": ["ES"], "ends_at": future})
        assert r.status_code == 404


# ---- per server geo policy ----
class TestGeoPolicy:
    def test_servers_and_policy(self, admin_h):
        r = requests.get(f"{BASE_URL}/api/security-center/servers", params={"site_ids": TEST_SITE}, headers=admin_h)
        assert r.status_code == 200, r.text
        s = r.json()["servers"][0]
        for k in ("firewall_enabled", "geo_allowlist_enabled", "allowed_countries", "events", "active_blocks"):
            assert k in s
        try:
            r = requests.put(f"{BASE_URL}/api/security-center/geo-policy", headers=admin_h,
                             json={"site_ids": [TEST_SITE], "geo_allowlist_enabled": True, "allowed_countries": ["BE", "nl"]})
            assert r.status_code == 200, r.text
            s = requests.get(f"{BASE_URL}/api/security-center/servers", params={"site_ids": TEST_SITE},
                             headers=admin_h).json()["servers"][0]
            assert s["allowed_countries"] == ["BE", "NL"]
            r = requests.put(f"{BASE_URL}/api/security-center/geo-policy", headers=admin_h,
                             json={"site_ids": [TEST_SITE], "geo_allowlist_enabled": True, "allowed_countries": ["BEL"]})
            assert r.status_code == 422
            r = requests.put(f"{BASE_URL}/api/security-center/geo-policy", headers=admin_h,
                             json={"site_ids": [TEST_SITE], "geo_allowlist_enabled": True, "allowed_countries": []})
            assert r.status_code == 400
        finally:
            r = requests.put(f"{BASE_URL}/api/security-center/geo-policy", headers=admin_h,
                             json={"site_ids": [TEST_SITE], "geo_allowlist_enabled": True, "allowed_countries": ["BE"]})
            assert r.status_code == 200
        s = requests.get(f"{BASE_URL}/api/security-center/servers", params={"site_ids": TEST_SITE},
                         headers=admin_h).json()["servers"][0]
        assert s["allowed_countries"] == ["BE"] and s["geo_allowlist_enabled"] is True


# ---- report / audit / uploads ----
def _png():
    raw = b"\x00\xff\x00\x00"
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


EICAR = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"


class TestReportAuditUploads:
    def test_report(self, admin_h):
        r = requests.get(f"{BASE_URL}/api/security-center/report", headers=admin_h)
        assert r.status_code == 200, r.text
        d = r.json()
        assert isinstance(d["score"], int)
        for k in ("logins", "logouts", "failed_logins", "changes", "uploads", "uploads_blocked", "geo_blocked"):
            assert k in d["summary"]
        assert d["servers"] and "recent" in d["audit"] and "engines" in d["uploads"]
        assert "mfa" in d and d["hardening"]
        print("score", d["score"], d["summary"], [(h["id"], h["status"]) for h in d["hardening"]])

    def test_upload_eicar_and_clean(self, admin_h):
        h = {**admin_h, "X-Main-Site-ID": MEDIA_SITE}
        r = requests.post(f"{BASE_URL}/api/media", headers=h,
                          files={"file": ("TEST_eicar.txt", io.BytesIO(EICAR), "text/plain")})
        assert r.status_code == 403, r.text
        assert "Blocked by Clara Global Protect" in r.text and "YARA:EICAR_Test_File" in r.text
        r = requests.post(f"{BASE_URL}/api/media", headers=h,
                          files={"file": ("TEST_clean.png", io.BytesIO(_png()), "image/png")})
        assert r.status_code == 201, r.text
        mid = r.json()["id"]
        d = requests.delete(f"{BASE_URL}/api/media/{mid}", headers=h)
        assert d.status_code in (200, 204), d.text
        logs = requests.get(f"{BASE_URL}/api/security-center/audit", params={"category": "upload"},
                            headers=admin_h).json()["logs"]
        actions = [l["action"] for l in logs[:20]]
        print(actions[:6], logs[0].get("details"))
        assert "File Uploaded" in actions and "Upload Blocked - Malware Scan" in actions
        blocked = next(l for l in logs if l["action"] == "Upload Blocked - Malware Scan")
        assert "scan_result" in str(blocked.get("details")) or "engines" in str(blocked.get("details"))

    def test_audit_change(self, admin_h):
        logs = requests.get(f"{BASE_URL}/api/security-center/audit", params={"category": "change"},
                            headers=admin_h).json()["logs"]
        assert logs, "no change audit entries"
        print(logs[0])
        assert any(l["action"].startswith(("POST /api/", "PUT /api/", "DELETE /api/")) and l.get("user_email") == ADMIN[0]
                   for l in logs[:30])

    def test_audit_q_filter(self, admin_h):
        logs = requests.get(f"{BASE_URL}/api/security-center/audit", params={"category": "auth", "q": "Login"},
                            headers=admin_h).json()["logs"]
        assert logs and all("login" in (l["action"] + (l.get("user_email") or "")).lower() for l in logs)


class TestLogout:
    # yannick's documented password "test" is invalid in DB (pre-existing), so a 2nd admin session is used
    def test_logout_only_current_session(self, admin_h):
        r, _ = do_login(*ADMIN)
        assert r.status_code == 200, r.text
        h = {"Authorization": f"Bearer {r.json()['token']}"}
        assert requests.get(f"{BASE_URL}/api/auth/me", headers=h).status_code == 200
        lo = requests.post(f"{BASE_URL}/api/auth/logout", headers=h)
        assert lo.status_code == 200
        assert requests.get(f"{BASE_URL}/api/auth/me", headers=h).status_code == 401
        assert requests.get(f"{BASE_URL}/api/auth/me", headers=admin_h).status_code == 200
        logs = requests.get(f"{BASE_URL}/api/security-center/audit", params={"category": "auth"},
                            headers=admin_h).json()["logs"]
        assert any(l["action"] == "Logout" and l.get("user_email") == ADMIN[0] for l in logs[:20])
        assert any(l["action"] == "Login" for l in logs[:20])


class TestForgotRateLimit:
    def test_forgot_rate_limit(self):
        codes = []
        for _ in range(7):
            r = requests.post(f"{BASE_URL}/api/auth/forgot-password", json={"email": "ratelimit-test@example.com"})
            codes.append(r.status_code)
        print(codes)
        assert 429 in codes
