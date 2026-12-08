"""Tracking links (QR codes) of one site are not visible from another site."""
import asyncio

from helpers import SITE_A, SITE_B, auth


def _qr(db, qid, site, team=None, created_by="net-admin", content_id=None):
    asyncio.run(db.qr_codes.insert_one({
        "id": qid, "code": qid, "api_token": "t", "target_url": f"https://{qid}.example", "tracking_enabled": True,
        "team_id": team, "main_site_id": site, "content_id": content_id, "created_by": created_by,
        "scan_count": 0, "unique_scan_count": 0, "created_at": "2026-01-01", "updated_at": "2026-01-01"}))


def test_list_only_shows_current_site(client, tokens, db):
    _qr(db, "qa", SITE_A)
    _qr(db, "qb", SITE_B)
    r = client.get("/api/qr-codes", headers=auth(tokens["network_admin"], SITE_A))
    assert r.status_code == 200, r.text
    assert {q["id"] for q in r.json()} == {"qa"}


def test_other_site_code_cannot_be_opened(client, tokens, db):
    _qr(db, "qb", SITE_B)
    h = auth(tokens["network_admin"], SITE_A)
    assert client.get("/api/qr-codes/qb", headers=h).status_code == 404
    assert client.get("/api/qr-codes/by-code/qb", headers=h).status_code == 404
    assert client.patch("/api/qr-codes/qb", json={"label": "x"}, headers=h).status_code == 404


def test_old_codes_get_their_site_from_the_article(client, tokens, db):
    import routers.qr_codes as qr_mod
    qr_mod._backfilled = False
    asyncio.run(db.content_items.insert_one({"id": "art-b", "main_site_id": SITE_B, "title": "x"}))
    _qr(db, "old", None, content_id="art-b")
    r = client.get("/api/qr-codes", headers=auth(tokens["network_admin"], SITE_A))
    assert "old" not in {q["id"] for q in r.json()}
    assert asyncio.run(db.qr_codes.find_one({"id": "old"}))["main_site_id"] == SITE_B
