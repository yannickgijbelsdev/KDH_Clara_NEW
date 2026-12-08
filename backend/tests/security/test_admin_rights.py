"""Punt 7: een rol die alleen content mag aanmaken, krijgt geen admin-acties."""
from helpers import SITE_A, auth


def test_creator_cannot_unpublish_all_news(client, tokens):
    r = client.post("/api/content/unpublish-all-news", headers=auth(tokens["editor_a"], SITE_A))
    assert r.status_code == 403, r.text


def test_creator_cannot_delete_permanently(client, tokens, db):
    import asyncio
    asyncio.run(db.content_items.insert_one({"id": "c1", "main_site_id": SITE_A, "title": "x", "is_deleted": True}))
    r = client.delete("/api/content/c1/permanent", headers=auth(tokens["editor_a"], SITE_A))
    assert r.status_code == 403, r.text


def test_site_admin_may_unpublish_all_news(client, tokens):
    r = client.post("/api/content/unpublish-all-news", headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code != 403, r.text


def test_middleware_no_longer_approves():
    import inspect
    from middleware import permission_middleware
    from services import auth as auth_service
    assert "permission_approved" not in inspect.getsource(permission_middleware)
    assert "permission_approved" not in inspect.getsource(auth_service)
