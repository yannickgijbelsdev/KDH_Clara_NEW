"""Animated featured image: countdown / HTML scene, saved, previewed and embedded."""
import asyncio

from helpers import SITE_A, auth


def _article(db, **extra):
    asyncio.run(db.content_items.insert_one({
        "id": "art-1", "slug": "cloudflare", "title": "Cloudflare", "type": "text", "status": "published",
        "approval_status": "approved", "main_site_id": SITE_A, "team_id": "team-a", "created_by": "admin-a",
        "created_at": "2026-12-11T10:00:00+00:00", "updated_at": "2026-12-11T10:00:00+00:00",
        "featured_image": {"url": "https://img.example/p.jpg", "s3_url": "https://img.example/p.jpg"}, **extra}))


COUNTDOWN = {"kind": "countdown", "countdown": {"target": "2026-12-31T23:59:59+01:00", "label": "Nog tot 2027",
                                                "ended_text": "Gelukkig nieuwjaar!", "position": "bottom", "theme": "glass"}}


def test_countdown_saved_and_served_as_embed(client, tokens, db):
    _article(db)
    h = auth(tokens["admin_a"], SITE_A)
    r = client.put("/api/content/art-1/image-animation", json=COUNTDOWN, headers=h)
    assert r.status_code == 200, r.text
    assert r.json()["image_animation"]["countdown"]["label"] == "Nog tot 2027"
    assert client.get("/api/content/art-1", headers=h).json()["image_animation"]["kind"] == "countdown"

    page = client.get("/api/news/articles/cloudflare/image")
    assert page.status_code == 200
    assert "Nog tot 2027" in page.text and "https://img.example/p.jpg" in page.text
    assert "frame-ancestors *" in page.headers["content-security-policy"]
    assert "x-frame-options" not in page.headers

    api = client.get("/api/news/articles/cloudflare").json()
    assert api["image_animation"]["kind"] == "countdown"
    assert api["image_animation"]["embed_url"].endswith("/api/news/articles/cloudflare/image")

    assert client.delete("/api/content/art-1/image-animation", headers=h).status_code == 200
    assert client.get("/api/news/articles/cloudflare").json()["image_animation"] is None


def test_html_scene_is_cleaned(client, tokens, db):
    _article(db)
    h = auth(tokens["admin_a"], SITE_A)
    r = client.put("/api/content/art-1/image-animation", headers=h, json={"kind": "html", "html": {
        "html": '<div class="x" onclick="alert(1)">Hi<script>alert(2)</script><img src=x onerror=alert(3)></div>',
        "css": ".x{color:red}</style><script>alert(4)</script> @import url(//evil.example/a.css); .y{background:url(javascript:alert(5))}",
    }})
    assert r.status_code == 200, r.text
    page = client.get("/api/news/articles/cloudflare/image").text
    for bad in ("onclick", "<script>alert", "onerror", "@import", "javascript:", "</style><script"):
        assert bad not in page, bad
    assert 'class="x"' in page and ".x{color:red}" in page


def test_bad_input_and_access(client, tokens, db):
    _article(db, status="draft")
    h = auth(tokens["admin_a"], SITE_A)
    assert client.put("/api/content/art-1/image-animation", json={"kind": "video"}, headers=h).status_code == 400
    bad = {"kind": "countdown", "countdown": {"target": "next friday"}}
    assert client.put("/api/content/art-1/image-animation", json=bad, headers=h).status_code == 400
    assert client.put("/api/content/art-1/image-animation", json=COUNTDOWN, headers=auth(tokens["admin_a"], "site-b")).status_code in (403, 404)
    # Not published yet: no public embed.
    client.put("/api/content/art-1/image-animation", json=COUNTDOWN, headers=h)
    assert client.get("/api/news/articles/cloudflare/image").status_code == 404
    # Builder preview works for drafts.
    r = client.post("/api/content/image-animation/render", json={"animation": COUNTDOWN, "image_url": "https://img.example/p.jpg"}, headers=h)
    assert r.status_code == 200 and "Nog tot 2027" in r.json()["html"]


def test_flip_clock_and_looping_video(client, tokens, db):
    _article(db, featured_video={"url": "https://cdn.example/loop.mp4", "mime_type": "video/mp4"})
    h = auth(tokens["admin_a"], SITE_A)
    flip = {"kind": "countdown", "countdown": {**COUNTDOWN["countdown"], "look": "flip"}}
    assert client.put("/api/content/art-1/image-animation", json=flip, headers=h).status_code == 200
    page = client.get("/api/news/articles/cloudflare/image")
    assert 'class="cd bottom glass flip' in page.text
    assert '<video class="photo" src="https://cdn.example/loop.mp4"' in page.text and "loop" in page.text and "muted" in page.text
    assert "media-src https:" in page.headers["content-security-policy"]
    api = client.get("/api/news/articles/cloudflare").json()["image_animation"]
    assert api["video_url"] == "https://cdn.example/loop.mp4" and api["kind"] == "countdown"

    # Video alone (no countdown) is still announced to sites.
    client.delete("/api/content/art-1/image-animation", headers=h)
    assert client.get("/api/news/articles/cloudflare").json()["image_animation"]["kind"] == "video"

    # Only real videos are taken.
    r = client.post("/api/content/art-1/featured-video", files={"file": ("x.mp4", b"<html>not a video", "video/mp4")}, headers=h)
    assert r.status_code in (400, 503)
    r = client.post("/api/content/art-1/featured-video", files={"file": ("x.png", b"\x89PNG....", "image/png")}, headers=h)
    assert r.status_code == 400


def test_animation_or_video_counts_as_cover_for_publishing():
    from routers.content import _content_has_image
    assert not _content_has_image({"id": "x"})
    assert _content_has_image({"id": "x", "featured_video": {"url": "https://cdn.example/a.mp4"}})
    assert _content_has_image({"id": "x", "image_animation": {"kind": "countdown"}})


def test_refused_autoplay_falls_back_to_animated_picture(client, tokens, db, monkeypatch):
    from services import video_preview
    asked = []
    monkeypatch.setattr(video_preview, "schedule", lambda cid, video: asked.append((cid, video["url"])))
    _article(db, featured_video={"url": "https://cdn.example/loop.mp4", "mime_type": "video/mp4", "file_storage_key": "a.mp4"})
    page = client.get("/api/news/articles/cloudflare/image")
    assert asked == [("art-1", "https://cdn.example/loop.mp4")]
    assert "data-still=" not in page.text
    assert page.text.count("<script nonce=") == 1  # runs without a countdown too

    asyncio.run(db.content_items.update_one({"id": "art-1"}, {"$set": {"featured_video.still_url": "https://cdn.example/s.webp"}}))
    page = client.get("/api/news/articles/cloudflare/image")
    assert 'data-still="https://cdn.example/s.webp"' in page.text and len(asked) == 1


def test_animated_copy_is_made_and_stored(client, db, monkeypatch, tmp_path):
    import shutil
    import subprocess

    import pytest
    from services import s3_storage, video_preview
    if not shutil.which("ffmpeg"):
        pytest.skip("needs ffmpeg")
    src = tmp_path / "loop.mp4"
    subprocess.run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc=d=1:s=320x180", str(src)], check=True)
    stored = {}

    def upload(path, key, ctype):
        stored[key] = open(path, "rb").read()
        return f"https://cdn.example/{key}"
    monkeypatch.setattr(s3_storage, "upload_local_file_to_s3", upload)
    video = {"url": str(src), "file_storage_key": "content/x_video_1.mp4"}
    _article(db, featured_video=video)
    asyncio.run(video_preview._make("art-1", video))
    assert stored["content/x_video_1_still.webp"][8:12] == b"WEBP" and b"ANIM" in stored["content/x_video_1_still.webp"][:64]
    item = asyncio.run(db.content_items.find_one({"id": "art-1"}))
    assert item["featured_video"]["still_url"] == "https://cdn.example/content/x_video_1_still.webp"
