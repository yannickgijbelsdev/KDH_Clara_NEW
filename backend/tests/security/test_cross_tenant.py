"""Punt 3: X-Main-Site-ID wordt alleen aanvaard voor sites waar je lid van bent."""
import pytest

from helpers import SITE_A, SITE_B, auth

SITE_SCOPED = ["/api/users", "/api/content", "/api/media", "/api/logs"]


@pytest.mark.parametrize("path", SITE_SCOPED)
def test_member_of_a_cannot_read_b(client, tokens, path):
    r = client.get(path, headers=auth(tokens["admin_a"], SITE_B))
    assert r.status_code == 403, f"{path}: {r.status_code} {r.text[:200]}"


@pytest.mark.parametrize("path", SITE_SCOPED)
def test_member_of_a_reads_a(client, tokens, path):
    r = client.get(path, headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code != 403, f"{path}: {r.text[:200]}"


def test_network_admin_reads_every_site(client, tokens):
    for site in (SITE_A, SITE_B):
        r = client.get("/api/users", headers=auth(tokens["network_admin"], site))
        assert r.status_code == 200, r.text


def test_unknown_site_is_refused(client, tokens):
    r = client.get("/api/users", headers=auth(tokens["admin_a"], "no-such-site"))
    assert r.status_code == 403


def test_public_routes_hide_site_ids(client, db):
    import asyncio
    asyncio.run(db.domain_configs.insert_one({"domain_type": "koodh", "subdomain": "news", "main_site_id": SITE_A}))
    asyncio.run(db.subdomain_routes.insert_one({"subdomain": "news", "target_path": "/site-a", "is_active": True}))
    r = client.get("/api/domains/routes/public")
    assert r.status_code == 200
    assert r.json()["site_domains"] == [{"subdomain": "news"}]
    assert "main_site_id" not in r.text and SITE_A not in str(r.json()["site_domains"])
