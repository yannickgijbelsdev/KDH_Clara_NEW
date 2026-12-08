"""Profile photos: one per account, also for network admins without a team."""
import asyncio
import io

from PIL import Image

from helpers import SITE_A, SITE_B, auth


def _png():
    b = io.BytesIO()
    Image.new("RGB", (40, 40), "red").save(b, "PNG")
    return b.getvalue()


def _fake_storage(monkeypatch):
    import routers.users as users
    import services.global_protect as gp

    async def upload(content, key, ct=None, *a, **k):
        return {"url": f"https://s3.test/{key}", "key": key}

    async def ok(*a, **k):
        return None
    monkeypatch.setattr(users, "is_s3_configured", lambda: True)
    monkeypatch.setattr(users, "upload_file_to_s3", upload)
    monkeypatch.setattr(gp, "check_and_raise", ok)


def test_network_admin_can_set_own_photo_without_a_team(client, tokens, db, monkeypatch):
    _fake_storage(monkeypatch)
    for headers in (auth(tokens["network_admin"]), auth(tokens["network_admin"], SITE_A)):
        r = client.post("/api/users/net-admin/avatar", files={"file": ("a.png", _png(), "image/png")}, headers=headers)
        assert r.status_code == 200, r.text
    u = asyncio.run(db.users.find_one({"id": "net-admin"}))
    assert u["avatar"]["s3_url"].startswith("https://s3.test/avatars/") and u["avatar_url"] == u["avatar"]["s3_url"]
    # Same account on another site: same photo.
    me = client.get("/api/auth/me", headers=auth(tokens["network_admin"], SITE_B)).json()
    assert me["avatar"]["s3_url"] == u["avatar"]["s3_url"]
    assert client.delete("/api/users/net-admin/avatar", headers=auth(tokens["network_admin"])).status_code == 200
    u = asyncio.run(db.users.find_one({"id": "net-admin"}))
    assert "avatar" not in u and "avatar_url" not in u


def test_photos_of_others_stay_protected(client, tokens, db, monkeypatch):
    _fake_storage(monkeypatch)
    f = {"file": ("a.png", _png(), "image/png")}
    assert client.post("/api/users/admin-a/avatar", files=f, headers=auth(tokens["admin_a"], SITE_A)).status_code == 200
    f = {"file": ("a.png", _png(), "image/png")}
    assert client.post("/api/users/admin-a/avatar", files=f, headers=auth(tokens["editor_a"], SITE_A)).status_code == 403
    # A site admin can't reach someone from another site.
    f = {"file": ("a.png", _png(), "image/png")}
    assert client.post("/api/users/member-b/avatar", files=f, headers=auth(tokens["admin_a"], SITE_A)).status_code == 404
