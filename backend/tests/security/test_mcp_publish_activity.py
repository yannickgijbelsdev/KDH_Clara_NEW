"""MCP: publishing articles, and the activity log behind the header indicator."""
import asyncio
import json

from helpers import SITE_A, auth


def _connector(client, tokens, who, scopes=("read", "drafts", "edit", "publish", "delete"), sites=None):
    r = client.post("/api/mcp/tokens", json={"name": "Claude", "sites": sites, **({"scopes": list(scopes)} if scopes is not None else {})}, headers=auth(tokens[who]))
    assert r.status_code == 200, r.text
    return r.json()["token"]


def _rpc(client, token, method, params=None, agent="Claude-User"):
    r = client.post("/api/mcp", json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
                    headers={"Authorization": f"Bearer {token}", "User-Agent": agent})
    assert r.status_code == 200, r.text
    return r.json()["result"]


def _call(client, token, tool, **args):
    res = _rpc(client, token, "tools/call", {"name": tool, "arguments": args})
    text = res["content"][0]["text"]
    return res["isError"], (text if res["isError"] else json.loads(text))


def test_admin_can_publish_with_a_credited_photo(client, tokens, db):
    t = _connector(client, tokens, "admin_a")
    _rpc(client, t, "initialize", {"protocolVersion": "2025-06-18", "clientInfo": {"name": "claude-ai", "version": "1"}})
    err, draft = _call(client, t, "create_draft", site="site-a", title="Hello world", body="Text",
                       image_url="https://img.example/p.jpg", image_credit="Photo: Ann")
    assert not err
    err, out = _call(client, t, "publish_article", site="site-a", id=draft["id"])
    assert not err and out["status"] == "published", out
    item = asyncio.run(db.content_items.find_one({"id": draft["id"]}))
    assert item["status"] == "published" and item["approval_status"] == "approved" and item["published_by"] == "admin-a"


def test_publish_needs_a_photo_with_credit(client, tokens, db):
    t = _connector(client, tokens, "admin_a")
    _, draft = _call(client, t, "create_draft", site="site-a", title="No photo", body="Text")
    err, msg = _call(client, t, "publish_article", site="site-a", id=draft["id"])
    assert err and "featured image" in msg
    _, draft = _call(client, t, "create_draft", site="site-a", title="No credit", body="Text", image_url="https://img.example/p.jpg")
    err, msg = _call(client, t, "publish_article", site="site-a", id=draft["id"])
    assert err and "credit" in msg
    assert _call(client, t, "create_draft", site="site-a", title="x", body="y", image_url="javascript:alert(1)")[0]


def test_editors_cannot_publish(client, tokens, db):
    asyncio.run(db.main_site_users.update_one({"user_id": "editor-a"}, {"$set": {"role": "editor"}}))
    t = _connector(client, tokens, "editor_a")
    _, draft = _call(client, t, "create_draft", site="site-a", title="Mine", body="Text",
                     image_url="https://img.example/p.jpg", image_credit="me")
    err, msg = _call(client, t, "publish_article", site="site-a", id=draft["id"])
    assert err and "admins" in msg
    assert asyncio.run(db.content_items.find_one({"id": draft["id"]}))["status"] == "draft"


def test_status_shows_app_and_what_was_asked(client, tokens, db):
    t = _connector(client, tokens, "admin_a")
    h = auth(tokens["admin_a"], SITE_A)
    assert client.get("/api/mcp/status", headers=h).json()["enabled"] is True
    _rpc(client, t, "initialize", {"protocolVersion": "2025-06-18", "clientInfo": {"name": "openai-mcp", "version": "1"}}, agent="openai-mcp/1.0")
    _call(client, t, "search_content", site="site-a", query="sinterklaas")
    st = client.get("/api/mcp/status", headers=h).json()
    assert st["clients"] == ["ChatGPT"] and st["active"] and st["active_client"] == "ChatGPT"
    assert st["recent"][0]["summary"] == "Searched site-a for “sinterklaas”" and st["recent"][0]["ok"]
    # Only your own log.
    other = client.get("/api/mcp/activity", headers=auth(tokens["network_admin"])).json()["items"]
    assert other == []
    assert len(client.get("/api/mcp/activity", headers=h).json()["items"]) == 1


def test_new_connectors_read_and_draft_only(client, tokens, db):
    t = _connector(client, tokens, "admin_a", scopes=None)
    names = {x["name"] for x in _rpc(client, t, "tools/list")["tools"]}
    assert names == {"list_sites", "get_schedule", "search_content", "get_article", "get_rundown", "list_categories", "create_draft"}
    _, draft = _call(client, t, "create_draft", site="site-a", title="x", body="y")
    err, msg = _call(client, t, "delete_article", site="site-a", id=draft["id"])
    assert err and "isn't allowed" in msg
    assert "deleted_at" not in asyncio.run(db.content_items.find_one({"id": draft["id"]}))


def test_each_person_sets_their_connectors_rights(client, tokens, db):
    t = _connector(client, tokens, "admin_a", scopes=["read", "drafts"])
    h = auth(tokens["admin_a"], SITE_A)
    tid = client.get("/api/mcp/tokens", headers=h).json()["tokens"][0]["id"]
    r = client.put(f"/api/mcp/tokens/{tid}", json={"scopes": ["drafts", "delete"]}, headers=h)
    assert r.status_code == 200 and r.json()["scopes"] == ["read", "drafts", "delete"]
    _, draft = _call(client, t, "create_draft", site="site-a", title="Bye", body="y")
    err, out = _call(client, t, "delete_article", site="site-a", id=draft["id"])
    assert not err and out["status"] == "in_trash"
    assert asyncio.run(db.content_items.find_one({"id": draft["id"]}))["deleted_via"] == "mcp"
    # Someone else can't change your connector.
    assert client.put(f"/api/mcp/tokens/{tid}", json={"scopes": ["publish"]}, headers=auth(tokens["network_admin"])).status_code == 404


def test_live_articles_need_publish_rights_to_edit_or_delete(client, tokens, db):
    t = _connector(client, tokens, "admin_a", scopes=["read", "drafts", "edit", "delete"])
    _, draft = _call(client, t, "create_draft", site="site-a", title="Live", body="y")
    asyncio.run(db.content_items.update_one({"id": draft["id"]}, {"$set": {"status": "published"}}))
    assert _call(client, t, "update_article", site="site-a", id=draft["id"], title="New")[0]
    assert _call(client, t, "delete_article", site="site-a", id=draft["id"])[0]
    t2 = _connector(client, tokens, "admin_a")
    err, out = _call(client, t2, "update_article", site="site-a", id=draft["id"], title="New", excerpt="Intro")
    assert not err and set(out["changed"]) == {"title", "excerpt"}
    assert not _call(client, t2, "unpublish_article", site="site-a", id=draft["id"])[0]
    assert asyncio.run(db.content_items.find_one({"id": draft["id"]}))["status"] == "ready"


def test_connector_can_be_limited_to_some_sites(client, tokens, db):
    t = _connector(client, tokens, "network_admin", scopes=["read"], sites=["site-b"])
    _, sites = _call(client, t, "list_sites")
    assert [x["slug"] for x in sites] == ["site-b"]
    assert _call(client, t, "search_content", site="site-a")[0]


def test_category_by_name_on_draft_and_live_article(client, tokens, db):
    asyncio.run(db.categories.insert_many([
        {"id": "cat-sc", "main_site_id": SITE_A, "name": "Social Club", "slug": "social-club"},
        {"id": "cat-n", "main_site_id": SITE_A, "name": "Nieuws", "slug": "nieuws"},
        {"id": "cat-b", "main_site_id": "site-b", "name": "Other site", "slug": "other"},
    ]))
    t = _connector(client, tokens, "admin_a")
    err, cats = _call(client, t, "list_categories", site="site-a")
    assert not err and [c["slug"] for c in cats] == ["nieuws", "social-club"]
    err, draft = _call(client, t, "create_draft", site="site-a", title="Tech", body="x", category="social club",
                       image_url="https://img.example/p.jpg", image_credit="Photo: me")
    assert not err
    assert asyncio.run(db.content_items.find_one({"id": draft["id"]}))["category_id"] == "cat-sc"
    _call(client, t, "publish_article", site="site-a", id=draft["id"])
    err, out = _call(client, t, "update_article", site="site-a", id=draft["id"], category="nieuws")
    assert not err and "category_id" in out["changed"]
    assert asyncio.run(db.content_items.find_one({"id": draft["id"]}))["category_id"] == "cat-n"
    err, msg = _call(client, t, "update_article", site="site-a", id=draft["id"], category="other")
    assert err and "Social Club" in msg  # other site's category isn't usable; lists this site's
    err, out = _call(client, t, "update_article", site="site-a", id=draft["id"], category="")
    assert asyncio.run(db.content_items.find_one({"id": draft["id"]}))["category_id"] is None


def test_markdown_and_formatting_like_the_editor(client, tokens, db):
    t = _connector(client, tokens, "admin_a")
    body = "## Wat is er aan de hand?\n\nCloudflare stopt met **1.1.1.1** in *België*.\n\n- een\n- twee\n\nMeer op [grk.fm](https://grk.fm) <u>vandaag</u>.\n\n<script>alert(1)</script>"
    err, d = _call(client, t, "create_draft", site="site-a", title="Opmaak", body=body)
    assert not err
    html = asyncio.run(db.content_items.find_one({"id": d["id"]}))["body"]
    for frag in ("<h2>", "<strong>1.1.1.1</strong>", "<em>België</em>", "<li>een</li>", "<u>vandaag</u>", 'href="https://grk.fm"'):
        assert frag in html, (frag, html)
    assert "<script" not in html

    err, out = _call(client, t, "format_article_text", site="site-a", id=d["id"], text="Cloudflare", styles=["bold", "underline"])
    assert not err and out["formatted"] == 1
    err, out = _call(client, t, "format_article_text", site="site-a", id=d["id"], text="Cloudflare stopt", styles=["link"], url="https://example.org")
    assert err  # crosses the formatting just added
    err, out = _call(client, t, "format_article_text", site="site-a", id=d["id"], text="vandaag", styles=["link"], url="javascript:alert(1)")
    assert err
    html = asyncio.run(db.content_items.find_one({"id": d["id"]}))["body"]
    assert "<strong><u>Cloudflare</u></strong>" in html
    err, art = _call(client, t, "get_article", site="site-a", id=d["id"])
    assert "<strong><u>Cloudflare</u></strong>" in art["body_html"]
