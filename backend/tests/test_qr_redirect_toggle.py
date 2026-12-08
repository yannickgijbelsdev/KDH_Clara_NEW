# QR codes: link QR stays stable; tracking link redirect toggled to a Clara article (iteration 194)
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


def _mk_article(permalink):
    cid = f"TEST_{uuid.uuid4()}"
    mdb.content_items.insert_one({"id": cid, "title": "TEST_QR redirect article", "status": "ready", "main_site_id": MAIN_SITE,
                                  "created_at": "2026-11-01T00:00:00+00:00", "updated_at": "2026-11-01T00:00:00+00:00"})
    created_items.append(cid)
    pid = f"TEST_{uuid.uuid4()}"
    mdb.content_item_publishes.insert_one({"id": pid, "content_item_id": cid, "wp_status": "publish",
                                           "wp_permalink": permalink, "updated_at": "2026-11-01T00:00:00+00:00"})
    created_pubs.append(pid)
    return cid


def _go(code):
    return requests.get(f"{BASE_URL}/api/q/{code}", headers=UA, allow_redirects=False)


def test_01_create_link_qr(s):
    r = s.post(f"{BASE_URL}/api/qr-codes", json={"label": "TEST_redirect_toggle", "destination_type": "url",
                                                 "target_url": ORIG, "tracking_enabled": True})
    assert r.status_code == 200, r.text
    d = r.json()
    created_qr.append(d["id"])
    state.update(id=d["id"], code=d["code"], tracking_url=d["tracking_url"])
    assert d["tracking_url"].endswith(f"/api/q/{d['code']}")
    g = _go(d["code"])
    assert g.status_code == 302 and g.headers["location"] == ORIG


def test_02_redirect_to_article_default_fallback(s):
    cid = _mk_article("https://example.org/TEST-article-live")
    state["cid"] = cid
    # Frontend sends fallback_url = original link when the fallback input is empty
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "article", "target_content_id": cid,
                                                                "target_wp_site_id": "", "fallback_url": ORIG,
                                                                "tracking_enabled": True})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["code"] == state["code"] and d["tracking_url"] == state["tracking_url"]
    assert d["fallback_url"] == ORIG and d["destination_type"] == "article"
    g = _go(state["code"])
    assert g.status_code == 302 and g.headers["location"] == "https://example.org/TEST-article-live"
    got = s.get(f"{BASE_URL}/api/qr-codes/{state['id']}").json()
    assert got["article_available"] is True and got["target_url"] == "https://example.org/TEST-article-live"
    assert got["tracking_url"] == state["tracking_url"]


def test_03_custom_fallback_and_offline(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "article", "target_content_id": state["cid"],
                                                                "fallback_url": "https://example.com/TEST-fb"})
    assert r.status_code == 200 and r.json()["fallback_url"] == "https://example.com/TEST-fb"
    mdb.content_items.update_one({"id": state["cid"]}, {"$set": {"deleted_at": "2026-11-02T00:00:00+00:00"}})
    g = _go(state["code"])
    assert g.status_code == 302 and g.headers["location"] == "https://example.com/TEST-fb"
    got = s.get(f"{BASE_URL}/api/qr-codes/{state['id']}").json()
    assert got["article_available"] is False
    mdb.content_items.update_one({"id": state["cid"]}, {"$unset": {"deleted_at": ""}})


def test_04_invalid_fallback_rejected(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "article", "target_content_id": state["cid"],
                                                                "fallback_url": "not a url"})
    assert r.status_code == 400


def test_05_missing_article_rejected(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "article", "target_content_id": "TEST_nope"})
    assert r.status_code == 400


def test_06_toggle_off_restores_original(s):
    r = s.patch(f"{BASE_URL}/api/qr-codes/{state['id']}", json={"destination_type": "url", "target_url": ORIG, "tracking_enabled": True})
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["code"] == state["code"] and d["tracking_url"] == state["tracking_url"]
    assert d["destination_type"] == "url" and d["target_content_id"] is None
    g = _go(state["code"])
    assert g.status_code == 302 and g.headers["location"] == ORIG


def test_07_unknown_code_404():
    assert _go("zzzzzzzz").status_code == 404
