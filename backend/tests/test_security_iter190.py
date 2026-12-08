# Iteration 190: upload audit dedupe, TOTP replay (older step), case-insensitive login,
# path traversal on /api/uploads/*, file proxy auth/prefix checks, admin password min length.
import io
import os
import struct
import subprocess
import time
import uuid
import zlib

import pyotp
import pytest
import requests
from pymongo import MongoClient

BASE_URL = os.environ.get("REACT_APP_BACKEND_URL", "").rstrip("/")
if not BASE_URL:
    with open("/app/frontend/.env") as f:
        for line in f:
            if line.startswith("REACT_APP_BACKEND_URL="):
                BASE_URL = line.split("=", 1)[1].strip().rstrip("/")

ADMIN = (os.environ.get("TEST_ADMIN_EMAIL", ""), os.environ.get("TEST_ADMIN_PASSWORD", ""))
MEDIA_SITE = "63154708-3320-444c-932d-aa3642b5090c"


def _env():
    env = {}
    for line in open("/app/backend/.env"):
        if "=" in line:
            k, v = line.strip().split("=", 1)
            env[k] = v.strip('"')
    return env


ENV = _env()
DB = MongoClient(ENV["MONGO_URL"])[ENV["DB_NAME"]]
SECRET = DB.users.find_one({"email": ADMIN[0]}, {"totp_secret": 1})["totp_secret"]
TOTP = pyotp.TOTP(SECRET)


def wait_fresh_step():
    """Wait until a new 30s step starts that has not been used yet (totp_last_step)."""
    for _ in range(70):
        u = DB.users.find_one({"email": ADMIN[0]}, {"totp_last_step": 1})
        last = u.get("totp_last_step", -1)
        now_step = int(time.time()) // 30
        if now_step > last and (time.time() % 30) < 25:
            return now_step
        time.sleep(1)
    raise RuntimeError("no fresh step")


def login(email, code):
    return requests.post(f"{BASE_URL}/api/auth/login", json={"email": email, "password": ADMIN[1], "totp_code": code})


@pytest.fixture(scope="module")
def state():
    return {}


# ---- 2FA replay + case-insensitive email ----
class TestTotpReplay:
    def test_login_then_older_and_same_step_rejected(self, state):
        step = wait_fresh_step()
        code = TOTP.at(step * 30)
        r = login(ADMIN[0], code)
        assert r.status_code == 200, r.text
        assert r.json()["token"]
        state["token"] = r.json()["token"]
        # same code -> rejected
        r2 = login(ADMIN[0], code)
        assert r2.status_code == 401, r2.text
        # older step (still within the ±1 window) -> rejected
        old = TOTP.at((step - 1) * 30)
        r3 = login(ADMIN[0], old)
        assert r3.status_code == 401, r3.text
        assert DB.users.find_one({"email": ADMIN[0]})["totp_last_step"] >= step

    def test_uppercase_email_login(self, state):
        step = wait_fresh_step()
        r = login("ADMKOODH@koodh.com", TOTP.at(step * 30))
        assert r.status_code == 200, r.text
        assert r.json()["user"]["email"] == ADMIN[0]


@pytest.fixture(scope="module")
def H(state):
    if "token" not in state:
        step = wait_fresh_step()
        r = login(ADMIN[0], TOTP.at(step * 30))
        assert r.status_code == 200, r.text
        state["token"] = r.json()["token"]
    return {"Authorization": f"Bearer {state['token']}"}


def _png():
    raw = b"\x00" + uuid.uuid4().bytes[:3]
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"tEXt", b"c\x00" + uuid.uuid4().hex.encode())
            + chunk(b"IEND", b""))


# ---- Upload creates exactly one audit entry ----
class TestUploadAudit:
    def test_single_upload_audit_entry(self, H):
        fname = f"TEST_iter190_{uuid.uuid4().hex[:8]}.png"
        h = {**H, "X-Main-Site-ID": MEDIA_SITE}
        r = requests.post(f"{BASE_URL}/api/media", headers=h, files={"file": (fname, io.BytesIO(_png()), "image/png")})
        assert r.status_code == 201, r.text
        mid = r.json()["id"]
        try:
            time.sleep(2)
            logs = requests.get(f"{BASE_URL}/api/security-center/audit", params={"category": "upload", "hours": 1},
                                headers=H).json()["logs"]
            mine = [l for l in logs if fname in str(l)]
            print("matching", mine)
            recent_uploaded = [l for l in logs[:5] if l["action"] == "File Uploaded"]
            print("recent", [(l.get("user_name") or l.get("user_email"), str(l.get("details"))[:120]) for l in recent_uploaded])
            assert len(mine) == 1, f"expected 1 audit row for {fname}, got {len(mine)}"
            s = str(mine[0])
            assert "admkoodh" in s or "Yannick" in s
            # no 'Onbekend' storage-key duplicate in the last seconds
            unknown = [l for l in logs[:5] if "Onbekend" in str(l) or not (l.get("user_email") or l.get("user_name") or l.get("user_id"))]
            assert not unknown, unknown
            # global_protect_logs
            gp = list(DB.global_protect_logs.find({"filename": fname}, {"_id": 0}))
            print("gp rows", len(gp))
            assert len(gp) <= 1
        finally:
            d = requests.delete(f"{BASE_URL}/api/media/{mid}", headers=h)
            assert d.status_code in (200, 204), d.text


# ---- Path traversal / file proxies ----
def curl(path, headers=None):
    cmd = ["curl", "-s", "--path-as-is", "-o", "/tmp/_body", "-w", "%{http_code}", f"{BASE_URL}{path}"]
    for k, v in (headers or {}).items():
        cmd += ["-H", f"{k}: {v}"]
    code = subprocess.check_output(cmd).decode()
    return int(code), open("/tmp/_body", "rb").read()


class TestPathTraversal:
    @pytest.mark.parametrize("p", [
        "/api/uploads/media/..%2F..%2F..%2F..%2Fetc%2Fpasswd",
        "/api/uploads/media/../../../../etc/passwd",
        "/api/uploads/featured_images/..%2F..%2F.env",
        "/api/uploads/featured_images/..%2F..%2Fbackend%2F.env",
        "/api/uploads/avatars/..%2F..%2F.env",
        "/api/uploads/branding/..%2F..%2F.env",
        "/api/uploads/editor-files/..%2F..%2F.env",
        "/api/uploads/media/%2Fetc%2Fpasswd",
    ])
    def test_traversal_404(self, p):
        code, body = curl(p)
        # Cloudflare edge answers 400 for '/etc/passwd' patterns before reaching the app (app itself returns 404)
        assert code == 404 or (code == 400 and b"cloudflare" in body), (code, body[:200])
        assert b"root:" not in body and b"MONGO_URL" not in body

    def test_files_no_token_401(self):
        r = requests.get(f"{BASE_URL}/api/files/clara-radio/anything.png")
        assert r.status_code == 401, r.text

    def test_files_bad_token_401(self):
        r = requests.get(f"{BASE_URL}/api/files/clara-radio/anything.png", params={"auth": "garbage"})
        assert r.status_code == 401, r.text

    def test_files_wrong_prefix_404(self, H):
        r = requests.get(f"{BASE_URL}/api/files/other/x.png", headers=H)
        assert r.status_code == 404, r.text

    def test_branding_wrong_prefix(self):
        r = requests.get(f"{BASE_URL}/api/branding/file/secret/x.png", allow_redirects=False)
        assert r.status_code == 404, r.text

    def test_task_attachment_wrong_prefix(self):
        r = requests.get(f"{BASE_URL}/api/task-boards/attachments/download/other/x.pdf", allow_redirects=False)
        assert r.status_code == 404, r.text

    def test_editor_s3_dotdot(self):
        code, _ = curl("/api/uploads/editor-files/s3/../x")
        # curl --path-as-is sends literally; ingress may normalise. Must not be 2xx/3xx.
        assert code == 404, code
        code2, _ = curl("/api/uploads/editor-files/s3/editor%2F..%2F..%2Fx")
        assert code2 == 404, code2

    def test_branding_public_and_logo(self):
        r = requests.get(f"{BASE_URL}/api/branding")
        print(r.status_code, r.text[:300])
        assert r.status_code == 200
        logo = r.json().get("logo_url")
        if logo and logo.startswith("/api/"):
            lr = requests.get(f"{BASE_URL}{logo}", allow_redirects=True)
            assert lr.status_code == 200, (logo, lr.status_code)


# ---- Admin password reset validation ----
class TestPasswordReset:
    def test_short_password_400(self, H):
        me = requests.get(f"{BASE_URL}/api/auth/me", headers=H).json()
        uid = me.get("id") or me.get("user", {}).get("id")
        before = DB.users.find_one({"id": uid}, {"password_hash": 1})["password_hash"]
        r = requests.put(f"{BASE_URL}/api/users/{uid}/password", headers={**H, "X-Main-Site-ID": MEDIA_SITE}, json={"password": "abcde"})
        assert r.status_code == 400, r.text
        assert "8" in r.text
        assert DB.users.find_one({"id": uid}, {"password_hash": 1})["password_hash"] == before
