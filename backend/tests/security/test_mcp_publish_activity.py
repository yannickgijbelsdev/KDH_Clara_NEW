"""MCP: publishing articles, and the activity log behind the header indicator."""
import asyncio
import json

from helpers import SITE_A, auth


def _connector(client, tokens, who):
    r = client.post("/api/mcp/tokens", json={"name": "Claude"}, headers=auth(tokens[who]))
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
