"""Clara Webview: who may change a website, and what can end up in its pages."""
import asyncio
import io
import json

import pytest

from helpers import SITE_A, SITE_B, auth

PAGE = "https://www.bakkerij.example"


@pytest.fixture
def site(client, tokens):
    r = client.post("/api/webview/sites", json={"name": "Bakkerij", "url": "www.bakkerij.example/nl/"}, headers=auth(tokens["network_admin"], SITE_A))
    assert r.status_code == 201, r.text
    return r.json()


def open_site(client, tokens, site, who="admin_a"):
    r = client.post(f"/api/webview/sites/{site['id']}/open", headers=auth(tokens[who], SITE_A))
    assert r.status_code == 200, r.text
    return r.json()["url"].split("#clara-edit=")[1]


def edit(client, action, origin=PAGE, **body):
    return client.post(f"/api/public/webview/edit/{action}", content=json.dumps(body), headers={"Origin": origin, "Content-Type": "text/plain;charset=UTF-8"})


@pytest.fixture
def token(client, tokens, site):
    return edit(client, "open", code=open_site(client, tokens, site)).json()["token"]


def published(client, site):
    return client.get(f"/api/public/webview/{site['key']}.json").json()["values"]


def test_only_koodh_connects_and_only_own_site_is_seen(client, tokens, site):
    new = {"name": "X", "url": "https://x.example"}
    assert client.post("/api/webview/sites", json=new, headers=auth(tokens["admin_a"], SITE_A)).status_code == 403
    assert client.delete(f"/api/webview/sites/{site['id']}", headers=auth(tokens["admin_a"], SITE_A)).status_code == 403
    assert [s["id"] for s in client.get("/api/webview/sites", headers=auth(tokens["admin_a"], SITE_A)).json()] == [site["id"]]
    # editor_a's role has no webview right; member_b is of another customer
    assert client.get("/api/webview/sites", headers=auth(tokens["editor_a"], SITE_A)).status_code == 403
    assert client.post(f"/api/webview/sites/{site['id']}/open", headers=auth(tokens["editor_a"], SITE_A)).status_code == 403
    assert client.get(f"/api/webview/sites/{site['id']}/changes", headers=auth(tokens["network_admin"], SITE_B)).status_code == 404
    assert client.post(f"/api/webview/sites/{site['id']}/publish", headers=auth(tokens["member_b"], SITE_A)).status_code == 403


@pytest.mark.parametrize("url", ["http://bakkerij.example", "javascript:alert(1)", "https://a@b.example", "https://", "ftp://x.example", "https://x y.example"])
def test_strange_addresses_are_refused(client, tokens, url):
    assert client.post("/api/webview/sites", json={"name": "X", "url": url}, headers=auth(tokens["network_admin"], SITE_A)).status_code == 400


def test_draft_publish_history_restore(client, tokens, site, token):
    h = auth(tokens["admin_a"], SITE_A)
    base = f"/api/webview/sites/{site['id']}"
    edit(client, "fields", token=token, fields=[{"key": "hero.title", "type": "text", "label": "Title", "page": "/", "original": "Welkom"}])
    r = edit(client, "save", token=token, key="hero.title", type="text", value={"text": "Vers brood"})
    assert r.status_code == 200 and r.json()["drafts"] == 1
    assert r.headers["access-control-allow-origin"] == PAGE
    assert published(client, site) == {}, "a draft is not public"
    assert "Vers brood" not in client.get(f"/api/public/webview/{site['key']}.js").text
    draft = client.get(f"{base}/changes", headers=h).json()["drafts"][0]
    assert (draft["original"], draft["draft"], draft["live"]) == ("Welkom", {"text": "Vers brood"}, None)

    assert client.post(f"{base}/publish", headers=h).json()["changed"] == ["Title"]
    assert published(client, site) == {"hero.title": {"type": "text", "text": "Vers brood"}}
    assert client.post(f"{base}/publish", headers=h).status_code == 400, "nothing left to publish"

    edit(client, "save", token=token, key="hero.title", type="text", value={"text": "Taart"})
    assert edit(client, "publish", token=token).json()["live"]["hero.title"]["text"] == "Taart"
    assert client.post(f"{base}/restore/1", headers=h).status_code == 200
    assert published(client, site)["hero.title"]["text"] == "Vers brood"
    # the same as published is no change; null is the original of the website
    assert edit(client, "save", token=token, key="hero.title", type="text", value={"text": "Vers brood"}).json()["drafts"] == 0
    assert edit(client, "save", token=token, key="hero.title", type="text", value=None).json()["drafts"] == 1
    edit(client, "publish", token=token)
    assert published(client, site) == {}
    assert client.post(f"{base}/restore/0", headers=h).status_code == 200
    assert [v["number"] for v in client.get(f"{base}/changes", headers=h).json()["versions"]] == [5, 4, 3, 2, 1]
    assert client.post(f"{base}/restore/99", headers=h).status_code == 404


def test_discard(client, tokens, site, token):
    h = auth(tokens["admin_a"], SITE_A)
    for key in ("a", "b", "c"):
        edit(client, "save", token=token, key=key, type="text", value={"text": "x"})
    url = f"/api/webview/sites/{site['id']}/drafts"
    assert client.delete(url, params={"key": "a"}, headers=h).json() == {"discarded": 1}
    assert client.delete(url, headers=h).json() == {"discarded": 2}


def test_code_works_once_and_only_on_that_website(client, tokens, site):
    code = open_site(client, tokens, site)
    token = edit(client, "open", code=code).json()["token"]
    assert edit(client, "open", code=code).status_code == 401
    assert edit(client, "open", token=token, origin="https://bakkerij.example").status_code == 200, "with or without www"
    for origin in ("https://evil.example", "", "http://www.bakkerij.example", "https://www.bakkerij.example.evil.example"):
        assert edit(client, "save", origin=origin, token=token, key="a", type="text", value={"text": "x"}).status_code == 403
    for wrong in ("", None, "nope", {"$gt": ""}, ["x"]):
        assert edit(client, "open", token=wrong).status_code == 401
    # a Clara sign-in is not an edit token and the other way round
    assert edit(client, "open", token=tokens["admin_a"]).status_code == 401
    assert client.get("/api/webview/sites", headers=auth(token, SITE_A)).status_code == 401


@pytest.mark.parametrize("what", ["signed out", "blocked", "left the site", "role without the right"])
def test_losing_access_ends_the_editing(client, db, site, token, what):
    asyncio.run({
        "signed out": lambda: db.sessions.update_many({"user_id": "admin-a"}, {"$set": {"active": False}}),
        "blocked": lambda: db.users.update_one({"id": "admin-a"}, {"$set": {"is_blocked": True}}),
        "left the site": lambda: db.main_site_users.delete_many({"user_id": "admin-a"}),
        "role without the right": lambda: db.main_site_users.update_one({"user_id": "admin-a"}, {"$set": {"role": "writer"}}),
    }[what]())
    assert edit(client, "save", token=token, key="a", type="text", value={"text": "x"}).status_code in (401, 403)
    assert edit(client, "publish", token=token).status_code in (401, 403)


def test_nothing_harmful_reaches_the_website(client, site, token):
    def save(kind, **value):
        return edit(client, "save", token=token, key="x", type=kind, value=value)
    html = save("rich", html='<b onclick="a()">ok</b><script>bad()</script><img src=x onerror=bad()><a href="javascript:bad()">l</a><iframe src="https://x.example"></iframe>').json()["value"]["html"]
    assert "<b>ok</b>" in html and not any(w in html for w in ("script", "onerror", "onclick", "javascript", "iframe", "img"))
    for href in ("javascript:alert(1)", " java\nscript:alert(1)", "data:text/html,x", "vbscript:x"):
        assert save("link", href=href).status_code == 400, href
        assert save("image", src=href).status_code == 400, href
    for href in ("/contact", "#top", "mailto:a@b.example", "tel:+3289", "https://x.example/?a=b:c"):
        assert save("link", href=href).json()["value"] == {"href": href}
    assert save("script", text="x").status_code == 400
    assert save("text", text={"a": 1}).status_code == 400
    assert save("text", text="x" * 10001).status_code == 400
    assert edit(client, "save", token=token, key="$bad key", type="text", value={"text": "x"}).status_code == 400
    save("text", text="</script><script>bad()//\u2028")
    edit(client, "publish", token=token)
    script = client.get(f"/api/public/webview/{site['key']}.js").text
    assert "</script>" not in script.split("'use strict'")[1] and "\\u003c/script>" in script and "\u2028" not in script


def test_script_is_kept_by_browsers_but_the_editor_answers_are_not(client, site, token):
    r = client.get(f"/api/public/webview/{site['key']}.js")
    assert r.headers["content-type"].startswith("text/javascript") and "max-age=0" in r.headers["cache-control"]
    same = {"If-None-Match": "W/" + r.headers["etag"]}
    again = client.get(f"/api/public/webview/{site['key']}.js", headers=same)
    assert again.status_code == 304 and "no-store" not in again.headers["cache-control"]
    edit(client, "save", token=token, key="a", type="text", value={"text": "x"})
    edit(client, "publish", token=token)
    assert client.get(f"/api/public/webview/{site['key']}.js", headers=same).status_code == 200
    assert r.headers["cross-origin-resource-policy"] == "cross-origin"
    assert client.get("/api/public/webview/editor.js").status_code == 200
    assert "no-store" in edit(client, "open", token=token).headers["cache-control"]
    assert client.get("/api/public/webview/unknown.js").status_code == 404


def test_picture(client, db, monkeypatch, site, token):
    from PIL import Image
    from routers import webview as router
    sent = {}

    async def store(body, key, kind, **_):
        sent.update(body=body, key=key, kind=kind)
        return {"url": f"https://s3.example/{key}", "key": key}
    monkeypatch.setattr(router, "is_s3_configured", lambda: True)
    monkeypatch.setattr(router, "upload_file_to_s3", store)

    def upload(body, name="foto.jpg", token=token):
        return client.post("/api/public/webview/edit/picture", data={"token": token}, files={"file": (name, body, "image/jpeg")}, headers={"Origin": PAGE})
    photo = io.BytesIO()
    exif = Image.Exif()
    exif[0x0112] = 6  # taken with the phone upright
    exif[0x010F] = "SecretCamera"
    Image.new("RGB", (4000, 3000), "red").save(photo, "JPEG", exif=exif)
    r = upload(photo.getvalue())
    assert r.status_code == 200, r.text
    with Image.open(io.BytesIO(sent["body"])) as made:
        assert made.size == (1800, 2400)
    assert b"SecretCamera" not in sent["body"]
    asset = asyncio.run(db.media_assets.find_one({"s3_url": r.json()["url"]}))
    assert asset["main_site_id"] == SITE_A
    assert upload(b"<svg onload=alert(1)>", "x.svg").status_code == 400
    assert upload(photo.getvalue(), token="nope").status_code == 401


def test_remove_website(client, db, tokens, site, token):
    edit(client, "save", token=token, key="a", type="text", value={"text": "x"})
    assert client.delete(f"/api/webview/sites/{site['id']}", headers=auth(tokens["network_admin"], SITE_A)).status_code == 204
    assert client.get(f"/api/public/webview/{site['key']}.js").status_code == 404
    assert edit(client, "open", token=token).status_code == 401
    assert asyncio.run(db.webview_fields.count_documents({})) == 0


def test_menu_shows_webview_when_there_is_a_website(client, tokens, site):
    assert client.get("/api/menu/counts", headers=auth(tokens["admin_a"], SITE_A)).json()["webview"] == 1
    assert client.get("/api/menu/counts", headers=auth(tokens["member_b"], SITE_B)).json()["webview"] == 0
