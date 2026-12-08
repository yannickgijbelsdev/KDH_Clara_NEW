"""Content Library shows people's real photos, not only initials."""
import asyncio

from routers.content import _attach_people, user_avatar_url


def test_avatar_from_any_stored_field():
    assert user_avatar_url({"avatar_url": "https://cdn/x.png"}) == "https://cdn/x.png"
    assert user_avatar_url({"avatar": {"s3_url": "https://s3/y.png"}}) == "https://s3/y.png"
    assert user_avatar_url({"avatar": {"file_key": "k.png"}}) == "/api/uploads/avatars/k.png"
    assert user_avatar_url({"avatar_url": "/koodh-avatar.png"}) is None
    assert user_avatar_url({"name": "No Photo"}) is None


def test_list_items_get_creator_and_editor_photos(client, db):
    asyncio.run(db.users.update_one({"id": "admin-a"}, {"$set": {"avatar": {"s3_url": "https://s3/a.png"}}}))
    asyncio.run(db.users.update_one({"id": "editor-a"}, {"$set": {"avatar_url": "https://cdn/e.png"}}))
    items = [{"id": "c1", "created_by": "admin-a", "last_edited_by": "editor-a"}]
    asyncio.run(_attach_people(items))
    assert items[0]["created_by_avatar"] == "https://s3/a.png"
    assert items[0]["last_edited_by_avatar"] == "https://cdn/e.png"
    assert items[0]["created_by_name"] == "Admin A"


def test_shared_resolver_prefers_upload_over_flat_field():
    from services.avatars import avatar_url_of
    from routers.shows import resolve_avatar_url
    u = {"avatar": {"s3_url": "https://s3/new.png"}, "avatar_url": "https://old/legacy.png"}
    assert avatar_url_of(u) == "https://s3/new.png"
    assert resolve_avatar_url({"url": "https://x/y.png"}) == "https://x/y.png"
