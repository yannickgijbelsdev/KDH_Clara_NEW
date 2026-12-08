# QR redirect modes (iteration 195): 'Clara article' vs 'Other page (URL)' (custom = destination url + fallback=original link)
import os
import subprocess
import time
import uuid
import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/backend/.env')
load_dotenv('/app/frontend/.env')
BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
ADMIN_EMAIL, ADMIN_PW = os.environ.get("TEST_ADMIN_EMAIL", ""), os.environ.get("TEST_ADMIN_PASSWORD", "")
MAIN_SITE = "63154708-3320-444c-932d-aa3642b5090c"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36"}
ORIG = "https://grk.fm/booklet"
CUSTOM = "https://example.org/page"

mdb = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
created_qr, created_items, created_pubs = [], [], []
state = {}


def _totp():
    return subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", ADMIN_EMAIL]).decode().strip()


@pytest.fixture(scope="module")
def s():
    sess = requests.Session()
    r = None
    for _ in range(3):
        r = sess.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW, "totp_code": _totp()})
        if r.status_code == 200:
            break
        time.sleep(31)
    if r.status_code != 200:
        pytest.skip(f"login failed {r.status_code} {r.text}")
    sess.headers.update({"Authorization": f"Bearer {r.json()['token']}", "X-Main-Site-ID": MAIN_SITE})
    yield sess
    for i in created_qr:
        mdb.qr_codes.delete_one({"id": i})
        mdb.qr_scans.delete_many({"qr_id": i})
    for i in created_items:
        mdb.content_items.delete_one({"id": i})
    for i in created_pubs:
        mdb.content_item_publishes.delete_one({"id": i})


def _mk_article(permalink=None):
    cid = f"TEST_{uuid.uuid4()}"
    mdb.content_items.insert_one({"id": cid, "title": "TEST_QR mode article", "status": "ready", "main_site_id": MAIN_SITE,
                                  "created_at": "2026-11-01T00:00:00+00:00", "updated_at": "2026-11-01T00:00:00+00:00"})
    created_items.append(cid)
    if permalink:
        pid = f"TEST_{uuid.uuid4()}"
        mdb.content_item_publishes.insert_one({"id": pid, "content_item_id": cid, "wp_status": "publish",
                                               "wp_permalink": permalink, "updated_at": "2026-11-01T00:00:00+00:00"})
        created_pubs.append(pid)
    return cid


def _go(code):
    return requests.head(f"{BASE_URL}/api/q/{code}", headers=UA, allow_redirects=False)


def test_01_create(s):
    r = s.post(f"{BASE_URL}/api/qr-codes", json={"label": "TEST_modes", "target_url": ORIG, "tracking_enabled": True})
    assert r.status_code == 200, r.text
    d = r.json()
    created_qr.append(d["id"])
    state.update(id=d["id"], code=d["code"], tracking_url=d["tracking_url"])
    assert _go(d["code"]).headers["location"] == ORIG


def test_02_custom_mode(s):
    # Payload exactly as QrCodeDialog sends for custom mode
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "url", "target_url": CUSTOM,
                                                                "fallback_url": ORIG, "tracking_enabled": True})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["tracking_url"] == state["tracking_url"] and d["target_url"] == CUSTOM and d["fallback_url"] == ORIG
    g = _go(state["code"])
    assert g.status_code == 302 and g.headers["location"] == CUSTOM
    got = s.get(f"{BASE_URL}/api/qr-codes/{state['id']}").json()
    assert got["destination_type"] == "url" and got["target_url"] == CUSTOM and got["fallback_url"] == ORIG


def test_03_custom_invalid_rejected(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "url", "target_url": "nope", "fallback_url": ORIG})
    assert r.status_code == 400
    assert _go(state["code"]).headers["location"] == CUSTOM


def test_04_article_unpublished_goes_to_fallback(s):
    cid = _mk_article(None)
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "article", "target_content_id": cid,
                                                                "target_wp_site_id": "", "fallback_url": ORIG, "tracking_enabled": True})
    assert r.status_code == 200, r.text
    assert _go(state["code"]).headers["location"] == ORIG
    got = s.get(f"{BASE_URL}/api/qr-codes/{state['id']}").json()
    assert got["article_available"] is False and got["target_content_id"] == cid
    opts = s.get(f"{BASE_URL}/api/qr-article-options", params={"id": cid}).json()
    assert opts["items"][0]["published"] == []


def test_05_article_published_goes_to_permalink(s):
    cid = _mk_article("https://example.org/TEST-live-195")
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "article", "target_content_id": cid,
                                                                "target_wp_site_id": "", "fallback_url": ORIG, "tracking_enabled": True})
    assert r.status_code == 200, r.text
    assert _go(state["code"]).headers["location"] == "https://example.org/TEST-live-195"


def test_06_article_to_custom(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "url", "target_url": CUSTOM, "fallback_url": ORIG})
    assert r.status_code == 200
    d = r.json()
    assert d["target_content_id"] is None and d["destination_type"] == "url"
    assert _go(state["code"]).headers["location"] == CUSTOM


def test_07_toggle_off(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "url", "target_url": ORIG,
                                                                "fallback_url": "", "tracking_enabled": True})
    assert r.status_code == 200
    d = r.json()
    assert d["fallback_url"] is None and d["code"] == state["code"] and d["tracking_url"] == state["tracking_url"]
    assert _go(state["code"]).headers["location"] == ORIG
