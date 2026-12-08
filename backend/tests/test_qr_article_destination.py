# QR codes: article destination (Clara article) + fallback URL + stable tracking link on destination change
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
REAL_ARTICLE = "7ef37dab-26d7-4d1e-b5e1-75b661473958"
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0 Safari/537.36"}

mdb = MongoClient(os.environ['MONGO_URL'])[os.environ['DB_NAME']]
created_qr, created_items, created_pubs = [], [], []


def _totp():
    return subprocess.check_output(["python3", "/app/backend/scripts/totp_code.py", ADMIN_EMAIL]).decode().strip()


@pytest.fixture(scope="module")
def s():
    sess = requests.Session()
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


def _mk_article(permalink=None, source_url=None):
    cid = f"TEST_{uuid.uuid4()}"
    mdb.content_items.insert_one({"id": cid, "title": "TEST_QR article", "status": "ready", "main_site_id": MAIN_SITE,
                                  "source_url": source_url, "created_at": "2026-11-01T00:00:00+00:00"})
    created_items.append(cid)
    if permalink:
        pid = f"TEST_{uuid.uuid4()}"
        mdb.content_item_publishes.insert_one({"id": pid, "content_item_id": cid, "wp_status": "publish",
                                               "wp_permalink": permalink, "updated_at": "2026-11-01T00:00:00+00:00"})
        created_pubs.append(pid)
    return cid


def _create(s, **body):
    r = s.post(f"{BASE_URL}/api/qr-codes", json={"label": "TEST_qr_article", **body})
    if r.status_code == 200:
        created_qr.append(r.json()["id"])
    return r


def _go(url):
    return requests.get(url, headers=UA, allow_redirects=False)


def test_create_article_qr_redirects_to_permalink(s):
    cid = _mk_article(permalink="https://example.org/test-permalink")
    r = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fallback")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["destination_type"] == "article" and d["target_content_id"] == cid
    assert d["target_content_title"] == "TEST_QR article"
    assert d["fallback_url"] == "https://example.com/fallback"
    assert d["target_url"] == "https://example.org/test-permalink"
    assert d["tracking_url"].endswith(f"/api/q/{d['code']}")
    g = _go(d["tracking_url"])
    assert g.status_code == 302 and g.headers["location"] == "https://example.org/test-permalink"
    got = s.get(f"{BASE_URL}/api/qr-codes/{d['id']}").json()
    assert got["article_available"] is True and got["target_url"] == "https://example.org/test-permalink"


def test_real_article_redirect(s):
    r = _create(s, destination_type="article", target_content_id=REAL_ARTICLE, fallback_url="https://example.com/fb")
    assert r.status_code == 200, r.text
    loc = _go(r.json()["tracking_url"]).headers.get("location")
    print("REAL ARTICLE redirects to:", loc)
    assert loc and loc.startswith("https://") and "wereldkampioen" in loc


MFY_WP, GRK_WP = "ec9c28fc-ee5d-4de5-a4f5-92000ea0ed6d", "909f83f6-ab2d-4173-9e13-6de4add054e8"
MFY_URL = "https://mfy.be/nieuws-uit-de-buurt/wereldkampioen-sledehondenrennen-stefan-goris-traint-in-zutendaalse-sneeuw/"


# Station choice: target_wp_site_id drives the redirect
@pytest.mark.parametrize("site,domain", [(MFY_WP, "mfy.be"), (GRK_WP, "grk.fm")])
def test_real_article_station_choice(s, site, domain):
    r = _create(s, destination_type="article", target_content_id=REAL_ARTICLE, target_wp_site_id=site, fallback_url="https://example.com/fb")
    assert r.status_code == 200, r.text
    d = r.json()
    assert d["target_wp_site_id"] == site and domain in d["target_url"]
    got = s.get(f"{BASE_URL}/api/qr-codes/{d['id']}").json()
    assert domain in got["target_url"]
    loc = _go(d["tracking_url"]).headers.get("location")
    assert domain in loc, f"redirect ignores station {site}: {loc}"


def test_patch_station_switch_keeps_link(s):
    d = _create(s, destination_type="article", target_content_id=REAL_ARTICLE, target_wp_site_id=MFY_WP, fallback_url="https://example.com/fb").json()
    p = s.patch(f"{BASE_URL}/api/qr-codes/{d['id']}", json={"target_wp_site_id": GRK_WP})
    assert p.status_code == 200, p.text
    assert p.json()["tracking_url"] == d["tracking_url"] and p.json()["target_wp_site_id"] == GRK_WP
    assert "grk.fm" in _go(d["tracking_url"]).headers["location"]


# Light picker endpoint
def test_options_title_search(s):
    r = s.get(f"{BASE_URL}/api/qr-article-options", params={"search": "sledehonden"})
    assert r.status_code == 200, r.text
    items = r.json()["items"]
    hit = [i for i in items if i["id"] == REAL_ARTICLE]
    assert hit, [i["title"] for i in items]
    sites = {p["site_name"] for p in hit[0]["published"]}
    assert {"MFY", "GRK"} <= sites
    assert all("sledehonden" in (i["title"] or "").lower() for i in items)
    assert set(hit[0]["published"][0]) == {"wp_site_id", "site_name", "url"}


def test_options_url_paste(s):
    r = s.get(f"{BASE_URL}/api/qr-article-options", params={"search": MFY_URL})
    d = r.json()
    assert [i["id"] for i in d["items"]] == [REAL_ARTICLE] and d["matched_wp_site_id"] == MFY_WP
    r2 = s.get(f"{BASE_URL}/api/qr-article-options", params={"search": MFY_URL.rstrip("/") + "?utm=x#a"}).json()
    assert [i["id"] for i in r2["items"]] == [REAL_ARTICLE]
    r3 = s.get(f"{BASE_URL}/api/qr-article-options", params={"search": "https://mfy.be/does-not-exist/"}).json()
    assert r3["items"] == [] and r3["matched_wp_site_id"] is None


def test_options_empty_and_regex_safe(s):
    r = s.get(f"{BASE_URL}/api/qr-article-options")
    assert r.status_code == 200 and len(r.json()["items"]) <= 30
    assert s.get(f"{BASE_URL}/api/qr-article-options", params={"search": "(.*[]"}).status_code == 200
    assert requests.get(f"{BASE_URL}/api/qr-article-options").status_code in (401, 403)


def test_source_url_not_used(s):
    cid = _mk_article(source_url="https://old-wp.example/dead")
    d = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fbsrc").json()
    assert _go(d["tracking_url"]).headers["location"] == "https://example.com/fbsrc"


def test_deleted_article_goes_to_fallback(s):
    cid = _mk_article(permalink="https://example.org/p2")
    d = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fb2").json()
    mdb.content_items.update_one({"id": cid}, {"$set": {"deleted_at": "2026-11-02T00:00:00+00:00"}})
    g = _go(d["tracking_url"])
    assert g.status_code == 302 and g.headers["location"] == "https://example.com/fb2"
    got = s.get(f"{BASE_URL}/api/qr-codes/{d['id']}").json()
    assert got["article_available"] is False and got["target_url"] == "https://example.com/fb2"
    mdb.content_items.delete_one({"id": cid})  # hard delete
    assert _go(d["tracking_url"]).headers["location"] == "https://example.com/fb2"


def test_unpublished_article_goes_to_fallback(s):
    cid = _mk_article(permalink="https://example.org/p3")
    d = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fb3").json()
    mdb.content_item_publishes.update_many({"content_item_id": cid}, {"$set": {"wp_status": "draft"}})
    assert _go(d["tracking_url"]).headers["location"] == "https://example.com/fb3"


def test_article_without_fallback_400(s):
    cid = _mk_article(permalink="https://example.org/p4")
    r = _create(s, destination_type="article", target_content_id=cid)
    assert r.status_code == 400 and "fallback" in r.json()["detail"].lower()


def test_article_missing_id_400(s):
    r = _create(s, destination_type="article", target_content_id="nope-does-not-exist", fallback_url="https://example.com")
    assert r.status_code == 400
    r = _create(s, destination_type="article", fallback_url="https://example.com")
    assert r.status_code == 400


def test_invalid_fallback_400(s):
    cid = _mk_article(permalink="https://example.org/p5")
    r = _create(s, destination_type="article", target_content_id=cid, fallback_url="not a url")
    assert r.status_code == 400


def test_patch_article_to_url_keeps_code(s):
    cid = _mk_article(permalink="https://example.org/p6")
    d = _create(s, destination_type="article", target_content_id=cid, fallback_url="https://example.com/fb6").json()
    p = s.patch(f"{BASE_URL}/api/qr-codes/{d['id']}", json={"destination_type": "url", "target_url": "https://example.com/test", "tracking_enabled": True})
    assert p.status_code == 200, p.text
    pd = p.json()
    assert pd["code"] == d["code"] and pd["tracking_url"] == d["tracking_url"] and pd["api_url"] == d["api_url"]
    assert pd["destination_type"] == "url" and pd["target_content_id"] is None
    assert _go(d["tracking_url"]).headers["location"] == "https://example.com/test"
    # and back to article
    p2 = s.patch(f"{BASE_URL}/api/qr-codes/{d['id']}", json={"destination_type": "article", "target_content_id": cid, "fallback_url": "https://example.com/fb6"})
    assert p2.status_code == 200 and p2.json()["code"] == d["code"]
    assert _go(d["tracking_url"]).headers["location"] == "https://example.org/p6"


def test_url_mode_regression(s):
    r = _create(s, target_url="https://example.com/plain")
    assert r.status_code == 200
    d = r.json()
    assert d["destination_type"] == "url"
    assert _go(d["tracking_url"]).headers["location"] == "https://example.com/plain"
    assert _create(s, target_url="ftp://x").status_code == 400
    assert _create(s).status_code == 400


def test_unknown_code_404():
    assert _go(f"{BASE_URL}/api/q/zzzzzzzz").status_code == 404
