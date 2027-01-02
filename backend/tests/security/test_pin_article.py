"""An article can be pinned at the top of its category: one per category,
first in the public News API list, and the pin goes when the category changes."""
import asyncio

from helpers import SITE_A, SITE_B, auth


def _article(aid, category, published_at, site=SITE_A, **extra):
    return {
        "id": aid, "title": aid, "type": "text", "status": "published",
        "approval_status": "approved", "main_site_id": site, "team_id": "team-a",
        "created_by": "admin-a", "category_id": category,
        "created_at": published_at, "updated_at": published_at, "published_at": published_at,
        **extra,
    }


def _seed(db):
    async def go():
        await db.categories.insert_many([
            {"id": "cat-news", "name": "Nieuws", "slug": "nieuws", "main_site_id": SITE_A},
            {"id": "cat-sport", "name": "Sport", "slug": "sport", "main_site_id": SITE_A},
        ])
        await db.content_items.insert_many([
            _article("old", "cat-news", "2026-12-01T10:00:00+00:00"),
            _article("new", "cat-news", "2026-12-20T10:00:00+00:00"),
            _article("newest", "cat-news", "2026-12-21T10:00:00+00:00"),
            _article("sport-1", "cat-sport", "2026-12-21T09:00:00+00:00"),
            _article("other-site", "cat-news", "2026-12-21T11:00:00+00:00", site=SITE_B),
        ])
    asyncio.run(go())


def _public_ids(client, category="nieuws"):
    r = client.get(f"/api/news/site-a/{category}")
    assert r.status_code == 200, r.text
    return [i["id"] for i in r.json()["items"]]


def test_pinned_article_comes_first_in_its_category(client, db, tokens):
    _seed(db)
    assert _public_ids(client) == ["newest", "new", "old"]

    r = client.put("/api/content/old/pin", json={"pinned": True}, headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 200, r.text
    assert r.json()["is_pinned"] is True
    assert _public_ids(client) == ["old", "newest", "new"]
    items = client.get("/api/news/site-a/nieuws").json()["items"]
    assert items[0]["is_pinned"] is True and items[1]["is_pinned"] is False
    # Other categories are untouched.
    assert _public_ids(client, "sport") == ["sport-1"]


def test_one_pin_per_category(client, db, tokens):
    _seed(db)
    h = auth(tokens["admin_a"], SITE_A)
    client.put("/api/content/old/pin", json={"pinned": True}, headers=h)
    client.put("/api/content/sport-1/pin", json={"pinned": True}, headers=h)
    client.put("/api/content/new/pin", json={"pinned": True}, headers=h)
    assert _public_ids(client) == ["new", "newest", "old"]
    old = asyncio.run(db.content_items.find_one({"id": "old"}))
    assert not old.get("is_pinned")
    # The pin in Sport stays.
    sport = asyncio.run(db.content_items.find_one({"id": "sport-1"}))
    assert sport["is_pinned"] is True


def test_unpin(client, db, tokens):
    _seed(db)
    h = auth(tokens["admin_a"], SITE_A)
    client.put("/api/content/old/pin", json={"pinned": True}, headers=h)
    r = client.put("/api/content/old/pin", json={"pinned": False}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["is_pinned"] is False
    assert _public_ids(client) == ["newest", "new", "old"]


def test_moving_to_another_category_drops_the_pin(client, db, tokens):
    _seed(db)
    h = auth(tokens["admin_a"], SITE_A)
    client.put("/api/content/old/pin", json={"pinned": True}, headers=h)
    r = client.put("/api/content/old", json={"category_id": "cat-sport"}, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["is_pinned"] is False
    assert _public_ids(client, "sport") == ["sport-1", "old"]


def test_article_without_category_cannot_be_pinned(client, db, tokens):
    _seed(db)
    asyncio.run(db.content_items.insert_one(_article("loose", None, "2026-12-21T08:00:00+00:00")))
    r = client.put("/api/content/loose/pin", json={"pinned": True}, headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 400


def test_other_site_cannot_pin(client, db, tokens):
    _seed(db)
    r = client.put("/api/content/old/pin", json={"pinned": True}, headers=auth(tokens["member_b"], SITE_B))
    assert r.status_code in (403, 404)
    old = asyncio.run(db.content_items.find_one({"id": "old"}))
    assert not old.get("is_pinned")


def test_without_site_header_no_pin_on_another_customers_article(client, db, tokens):
    """Every customer shares one team, so leaving out X-Main-Site-ID must not
    open other customers' articles (nor return them in the response)."""
    _seed(db)
    asyncio.run(db.users.update_many({}, {"$set": {"team_id": "team-a"}}))
    r = client.put("/api/content/old/pin", json={"pinned": True}, headers=auth(tokens["member_b"]))
    assert r.status_code == 404, r.text
    old = asyncio.run(db.content_items.find_one({"id": "old"}))
    assert not old.get("is_pinned")
    # The same for an account without a team.
    asyncio.run(db.users.update_many({}, {"$unset": {"team_id": ""}}))
    r = client.put("/api/content/old/pin", json={"pinned": True}, headers=auth(tokens["member_b"]))
    assert r.status_code == 404, r.text
    # A network admin of the environment still can.
    r = client.put("/api/content/old/pin", json={"pinned": True}, headers=auth(tokens["network_admin"]))
    assert r.status_code == 200, r.text
