"""An article drafted through the MCP connector (photo given as a link)
must not break the Content Library list."""
import asyncio

from helpers import SITE_A, auth


def test_library_lists_mcp_draft_with_linked_photo(client, db, tokens):
    now = "2026-12-11T10:00:00+00:00"
    asyncio.run(db.content_items.insert_one({
        "id": "mcp-1", "title": "From MCP", "type": "text", "status": "draft",
        "main_site_id": SITE_A, "team_id": "team-a", "created_by": "admin-a",
        "created_via": "mcp", "created_at": now, "updated_at": now,
        # Shape older MCP drafts were saved with: only a link and a credit.
        "featured_image": {"url": "https://example.org/photo.jpg", "photo_credit": "Photo: someone"},
    }))
    r = client.get("/api/content", headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 200, r.text
    item = next(i for i in r.json() if i["id"] == "mcp-1")
    assert item["featured_image"]["url"] == "https://example.org/photo.jpg"
    r = client.get("/api/content/mcp-1", headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 200, r.text
