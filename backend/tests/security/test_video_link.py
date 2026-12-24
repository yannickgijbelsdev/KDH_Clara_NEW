"""Clara Frames Studio sends live video to a Video Endpoint, viewers get it as HLS."""
import asyncio
from datetime import datetime, timedelta, timezone

import pytest

from helpers import SITE_A, SITE_B, auth
from services import live_video

PIECE = (b"\x47" + b"\x00" * 187) * 20


@pytest.fixture(autouse=True)
def live_dir(tmp_path, monkeypatch):
    monkeypatch.setattr(live_video, "LIVE_DIR", tmp_path)
    monkeypatch.setattr(live_video, "START_WITH", 1)
    return tmp_path


@pytest.fixture
def key(client, tokens):
    return make_key(client, tokens["admin_a"], SITE_A)


def make_key(client, token, site):
    r = client.post("/api/video-link/keys", json={"name": "Studio"}, headers=auth(token, site))
    assert r.status_code == 201, r.text
    return r.json()["key"]


def make_endpoint(client, key, name="Live"):
    r = client.post("/api/video-link/endpoints", json={"name": name}, headers=auth(key))
    assert r.status_code == 201, r.text
    return r.json()["id"]


def send(client, key, endpoint, number, run="r1", source="s1", data=PIECE, seconds=4):
    return client.put(f"/api/video-link/endpoints/{endpoint}/pieces/{run}/{number}",
                      params={"source": source, "seconds": seconds}, content=data, headers=auth(key))


def watch(client, endpoint):
    return client.get(f"/api/videos/watch/{endpoint}/live.m3u8")


def age(db, endpoint, seconds):
    then = (datetime.now(timezone.utc) - timedelta(seconds=seconds)).isoformat()
    asyncio.run(db.video_endpoints.update_one({"id": endpoint}, {"$set": {"live.last_at": then}}))


def test_a_broadcast_from_start_to_end(client, key, live_dir):
    endpoint = make_endpoint(client, key)
    public = client.get(f"/api/videos/public/{endpoint}").json()
    assert public["platform"] == "live" and not public["is_live"]
    assert f"/api/videos/watch/{endpoint}" in public["embed_html"]
    assert watch(client, endpoint).status_code == 404

    for n in range(20):
        assert send(client, key, endpoint, n).status_code == 204
    text = watch(client, endpoint).text
    files = [line for line in text.splitlines() if line.endswith(".ts")]
    assert "#EXT-X-MEDIA-SEQUENCE:13\n" in text and len(files) == live_video.LISTED
    assert "#EXT-X-DISCONTINUITY\n" not in text and "ENDLIST" not in text
    piece = client.get(f"/api/videos/watch/{endpoint}/{files[-1]}")
    assert piece.content == PIECE and piece.headers["content-type"] == "video/mp2t"
    # A Chromecast reads the video from a page of Google.
    for path in ("live.m3u8", files[-1]):
        got = client.get(f"/api/videos/watch/{endpoint}/{path}", headers={"Origin": "https://www.gstatic.com"})
        assert got.headers["access-control-allow-origin"] == "*"
    assert len(list((live_dir / endpoint).iterdir())) == live_video.KEEP
    public = client.get(f"/api/videos/public/{endpoint}").json()
    assert public["is_live"] and "live" not in public

    assert client.post(f"/api/video-link/endpoints/{endpoint}/stop", params={"source": "s1"}, headers=auth(key)).status_code == 204
    assert "#EXT-X-ENDLIST" in watch(client, endpoint).text
    assert not client.get(f"/api/videos/public/{endpoint}").json()["is_live"]


def test_viewers_start_with_enough_video_in_hand(client, key, monkeypatch):
    monkeypatch.setattr(live_video, "START_WITH", 3)
    endpoint = make_endpoint(client, key)
    for n, status in enumerate((404, 404, 200)):
        send(client, key, endpoint, n)
        assert watch(client, endpoint).status_code == status


def test_a_piece_that_arrives_twice_counts_once_and_a_jump_is_marked(client, key):
    endpoint = make_endpoint(client, key)
    for n in (0, 1, 1, 0):
        assert send(client, key, endpoint, n).status_code == 204
    assert watch(client, endpoint).text.count(".ts") == 2
    send(client, key, endpoint, 4)              # 2 and 3 were lost
    send(client, key, endpoint, 0, run="r2")    # the stream of the studio started again
    text = watch(client, endpoint).text
    assert text.count("#EXT-X-DISCONTINUITY\n") == 2 and text.count(".ts") == 4


def test_numbers_go_on_after_a_pause(client, key, db):
    endpoint = make_endpoint(client, key)
    for n in range(3):
        send(client, key, endpoint, n)
    age(db, endpoint, 3600)
    assert watch(client, endpoint).status_code == 404
    assert not client.get(f"/api/videos/public/{endpoint}").json()["is_live"]
    send(client, key, endpoint, 0, run="r2", source="s2")
    text = watch(client, endpoint).text
    assert "#EXT-X-MEDIA-SEQUENCE:4\n" in text and text.count(".ts") == 1


def test_a_second_studio_cannot_break_in(client, key):
    endpoint = make_endpoint(client, key)
    send(client, key, endpoint, 0)
    assert send(client, key, endpoint, 0, run="x", source="s2").status_code == 409
    client.post(f"/api/video-link/endpoints/{endpoint}/stop", params={"source": "s2"}, headers=auth(key))
    assert "ENDLIST" not in watch(client, endpoint).text


def test_live_takes_the_place_of_the_usual_video(client, key, tokens):
    headers = auth(tokens["admin_a"], SITE_A)
    made = client.post("/api/videos", json={"name": "YT", "embed_code": "https://youtu.be/dQw4w9WgXcQ"}, headers=headers).json()
    assert made["platform"] == "youtube"
    send(client, key, made["id"], 0)
    assert client.get(f"/api/videos/{made['id']}", headers=headers).json()["platform"] == "live"
    client.post(f"/api/video-link/endpoints/{made['id']}/stop", params={"source": "s1"}, headers=auth(key))
    assert client.get(f"/api/videos/{made['id']}", headers=headers).json()["platform"] == "youtube"


def test_a_key_works_for_its_own_site_only(client, key, tokens):
    other = make_key(client, tokens["member_b"], SITE_B)
    endpoint = make_endpoint(client, key)
    assert [e["id"] for e in client.get("/api/video-link", headers=auth(key)).json()["endpoints"]] == [endpoint]
    assert client.get("/api/video-link", headers=auth(other)).json()["endpoints"] == []
    assert send(client, other, endpoint, 0).status_code == 404
    assert client.post(f"/api/video-link/endpoints/{endpoint}/stop", params={"source": "s1"}, headers=auth(other)).status_code == 404


@pytest.mark.parametrize("bad", ["", "nonsense", "Bearer"])
def test_without_a_good_key_nothing_works(client, key, bad):
    endpoint = make_endpoint(client, key)
    assert client.get("/api/video-link", headers=auth(bad)).status_code == 401
    assert client.post("/api/video-link/endpoints", json={"name": "x"}, headers=auth(bad)).status_code == 401
    assert send(client, bad, endpoint, 0).status_code == 401


def test_keys_are_made_and_removed_by_editors_of_the_site(client, key, tokens):
    mine = auth(tokens["admin_a"], SITE_A)
    listed = client.get("/api/video-link/keys", headers=mine).json()
    assert len(listed) == 1 and "key" not in listed[0] and "key_hash" not in listed[0]
    path = f"/api/video-link/keys/{listed[0]['id']}"
    assert client.delete(path, headers=auth(tokens["member_b"], SITE_B)).status_code == 404
    assert client.get("/api/video-link/keys", headers=auth(tokens["member_b"], SITE_A)).status_code == 403
    assert client.post("/api/video-link/keys", json={}, headers=auth(tokens["editor_a"], SITE_A)).status_code == 403
    assert client.delete(path, headers=mine).status_code == 204
    assert client.get("/api/video-link", headers=auth(key)).status_code == 401


def test_only_video_is_accepted(client, key):
    endpoint = make_endpoint(client, key)
    for data in (b"", b"<script>", b"\x47" * 100, b"<" + PIECE[1:]):
        assert send(client, key, endpoint, 0, data=data).status_code == 400
    for seconds in (0, 31, "nan"):
        assert send(client, key, endpoint, 0, seconds=seconds).status_code == 422
    assert watch(client, endpoint).status_code == 404


def test_a_piece_that_is_too_large_is_refused(client, key, monkeypatch):
    monkeypatch.setattr(live_video, "MAX_PIECE_BYTES", 1000)
    assert send(client, key, make_endpoint(client, key), 0).status_code == 413


def test_the_player_can_be_shown_on_other_sites_and_runs_only_its_own_script(client, key, tokens):
    endpoint = make_endpoint(client, key, name="</title><script>alert(1)</script>")
    client.put(f"/api/videos/{endpoint}", json={"poster_url": 'https://x.test/a.jpg"</script><script>alert(2)//'},
               headers=auth(tokens["admin_a"], SITE_A))
    page = client.get(f"/api/videos/watch/{endpoint}")
    assert "<script>alert" not in page.text
    assert "frame-ancestors *" in page.headers["content-security-policy"] and "x-frame-options" not in page.headers
    assert "'unsafe-inline'" not in page.headers["content-security-policy"].split("script-src")[1].split(";")[0]
    assert "controls muted" in page.text  # always starts without sound
    assert client.get(f"/api/videos/watch/{endpoint}?card=1").status_code == 200
    assert client.get("/api/videos/watch/hls.js").headers["content-type"].startswith("text/javascript")


def test_only_pieces_can_be_read(client, key):
    endpoint = make_endpoint(client, key)
    send(client, key, endpoint, 0)
    for file in ("..%2f..%2fserver.py", "%2e%2e/x.ts", "1-00000000.ts", "x.ts"):
        assert client.get(f"/api/videos/watch/{endpoint}/{file}").status_code == 404


def test_removing_the_endpoint_removes_its_video(client, key, tokens, live_dir):
    endpoint = make_endpoint(client, key)
    send(client, key, endpoint, 0)
    assert client.delete(f"/api/videos/{endpoint}", headers=auth(tokens["admin_a"], SITE_A)).status_code == 204
    assert not (live_dir / endpoint).exists()
    assert send(client, key, endpoint, 1).status_code == 404
