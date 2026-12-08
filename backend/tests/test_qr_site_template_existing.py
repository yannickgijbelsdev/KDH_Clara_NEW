# QR codes: Clara-custom-site article URL template + "use an existing (printed) tracking link" lookup
import os
import subprocess
import time
import uuid
from urllib.parse import quote
import pytest
import requests
from dotenv import load_dotenv
from pymongo import MongoClient

load_dotenv('/app/backend/.env')
load_dotenv('/app/frontend/.env')
BASE_URL = os.environ.get("REACT_APP_BACKEND_URL").rstrip("/")
ADMIN_EMAIL, ADMIN_PW = os.environ.get("TEST_ADMIN_EMAIL", ""), os.environ.get("TEST_ADMIN_PASSWORD", "")
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36"}

mdb = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
TEST_SITE = f"TEST_site_{uuid.uuid4().hex[:8]}"
created_qr, created_items = [], []


def _totp():
    return subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", ADMIN_EMAIL]).decode().strip()


@pytest.fixture(scope="module")
def s():
    mdb.main_sites.insert_one({"id": TEST_SITE, "name": "TEST_QR site"})
    sess = requests.Session()
    r = None
    for _ in range(3):
        r = sess.post(f"{BASE_URL}/api/auth/login", json={"email": ADMIN_EMAIL, "password": ADMIN_PW, "totp_code": _totp()})
        if r.status_code == 200:
            break
        time.sleep(31)
    if r.status_code != 200:
        pytest.skip(f"login failed {r.status_code} {r.text}")
    sess.headers.update({"Authorization": f"Bearer {r.json()['token']}", "X-Main-Site-ID": TEST_SITE})
    yield sess
    for i in created_qr:
        mdb.qr_codes.delete_one({"id": i})
        mdb.qr_scans.delete_many({"qr_id": i})
    for i in created_items:
        mdb.content_items.delete_one({"id": i})
    mdb.main_sites.delete_one({"id": TEST_SITE})


def _mk(status="published", approval="approved", slug=None):
    cid = f"TEST_{uuid.uuid4()}"
    mdb.content_items.insert_one({"id": cid, "title": f"TEST_QR site {cid[-6:]}", "status": status, "approval_status": approval,
                                  "slug": slug or f"test-slug-{cid[-6:]}", "main_site_id": TEST_SITE, "deleted_at": None,
                                  "updated_at": "2026-11-20T00:00:00+00:00"})
    created_items.append(cid)
    return cid


def _create(s, **body):
    r = s.post(f"{BASE_URL}/api/qr-codes", json={"label": "TEST_qr_site", **body})
    if r.status_code == 200:
        created_qr.append(r.json()["id"])
    return r


def _go(url):
    return requests.get(url, headers=UA, allow_redirects=False)


# Article on a non-WP site without template: options shows is_public, site_url None
def test_options_no_template(s):
    cid = _mk()
    d = s.get(f"{BASE_URL}/api/qr-article-options", params={"id": cid}).json()
    it = d["items"][0]
    assert it["is_public"] is True and it["site_url"] is None and it["published"] == []
    assert d["article_url_template"] is None


def test_template_validation(s):
    cid = _mk()
    for bad in ["https://example.be/nieuws/", "ftp://x/{slug}", "example.be/{slug}", "https://a b/{slug}"]:
        r = s.put(f"{BASE_URL}/api/qr-article-url-template", json={"content_id": cid, "template": bad})
        assert r.status_code == 400, (bad, r.text)
    r = s.put(f"{BASE_URL}/api/qr-article-url-template", json={"content_id": "nope", "template": "https://x.be/{slug}"})
    assert r.status_code == 404
    assert requests.put(f"{BASE_URL}/api/qr-article-url-template", json={"content_id": cid, "template": "https://x.be/{slug}"}).status_code in (401, 403)


def test_template_redirect_flow(s):
    cid = _mk(slug="mijn-artikel")
    q = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fbsite").json()
    assert _go(q["tracking_url"]).headers["location"] == "https://example.com/fbsite"
    r = s.put(f"{BASE_URL}/api/qr-article-url-template", json={"content_id": cid, "template": " https://example.be/nieuws/{slug} "})
    assert r.status_code == 200, r.text
    assert r.json() == {"main_site_id": TEST_SITE, "article_url_template": "https://example.be/nieuws/{slug}"}
    assert mdb.main_sites.find_one({"id": TEST_SITE})["article_url_template"] == "https://example.be/nieuws/{slug}"
    it = s.get(f"{BASE_URL}/api/qr-article-options", params={"id": cid}).json()
    assert it["items"][0]["site_url"] == "https://example.be/nieuws/mijn-artikel"
    assert it["article_url_template"] == "https://example.be/nieuws/{slug}"
    g = _go(q["tracking_url"])
    assert g.status_code == 302 and g.headers["location"] == "https://example.be/nieuws/mijn-artikel"
    got = s.get(f"{BASE_URL}/api/qr-codes/{q['id']}").json()
    assert got["article_available"] is True and got["target_url"] == "https://example.be/nieuws/mijn-artikel"


def test_unpublished_goes_to_fallback_even_with_template(s):
    mdb.main_sites.update_one({"id": TEST_SITE}, {"$set": {"article_url_template": "https://example.be/nieuws/{slug}"}})
    for status, appr in (("ready", "approved"), ("published", "pending")):
        cid = _mk(status=status, approval=appr)
        it = s.get(f"{BASE_URL}/api/qr-article-options", params={"id": cid}).json()["items"][0]
        assert it["site_url"] is None and it["is_public"] is False
        q = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fbu").json()
        assert _go(q["tracking_url"]).headers["location"] == "https://example.com/fbu"


# Existing / printed tracking link lookup
def test_by_code_plain_and_url(s):
    q = _create(s, target_url="https://example.com/printed").json()
    a = s.get(f"{BASE_URL}/api/qr-codes/by-code/{q['code']}")
    assert a.status_code == 200 and a.json()["id"] == q["id"] and a.json()["tracking_url"] == q["tracking_url"]
    b = s.get(f"{BASE_URL}/api/qr-codes/by-code/{quote(q['tracking_url'], safe='')}")
    print("full URL lookup:", b.status_code, b.text[:200])
    assert b.status_code == 200 and b.json()["code"] == q["code"]
    c = s.get(f"{BASE_URL}/api/qr-codes/by-code/{quote(q['tracking_url'] + '/', safe='')}")
    assert c.status_code == 200 and c.json()["code"] == q["code"]


def test_by_code_unknown_and_unauth(s):
    r = s.get(f"{BASE_URL}/api/qr-codes/by-code/zzzzzzzz")
    assert r.status_code == 404 and r.json()["detail"] == "No tracking link found with that code"
    assert requests.get(f"{BASE_URL}/api/qr-codes/by-code/zzzzzzzz").status_code in (401, 403)


def test_by_code_team_scope(s):
    # A record from another team (or another user without team) must not be found
    qid, code = f"TEST_{uuid.uuid4().hex}", "tst" + uuid.uuid4().hex[:5]
    mdb.qr_codes.insert_one({"id": qid, "code": code, "api_token": "x", "team_id": "TEST_other_team", "created_by": "someone",
                             "target_url": "https://example.com/other", "destination_type": "url", "tracking_enabled": True})
    created_qr.append(qid)
    assert s.get(f"{BASE_URL}/api/qr-codes/by-code/{code}").status_code == 404
    mdb.qr_codes.update_one({"id": qid}, {"$set": {"team_id": None, "created_by": "someone-else"}})
    assert s.get(f"{BASE_URL}/api/qr-codes/by-code/{code}").status_code == 404


def test_relink_then_patch_keeps_code(s):
    q = _create(s, target_url="https://example.com/booklet").json()
    found = s.get(f"{BASE_URL}/api/qr-codes/by-code/{q['code']}").json()
    before = mdb.qr_codes.count_documents({})
    p = s.patch(f"{BASE_URL}/api/qr-codes/{found['id']}", json={"destination_type": "url", "target_url": "https://example.com/new-dest",
                                                                  "fallback_url": "https://example.com/booklet", "tracking_enabled": True})
    assert p.status_code == 200 and p.json()["code"] == q["code"]
    assert mdb.qr_codes.count_documents({}) == before
    assert _go(q["tracking_url"]).headers["location"] == "https://example.com/new-dest"
