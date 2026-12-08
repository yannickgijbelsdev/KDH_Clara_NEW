"""Punt 8: HTML wordt opgeschoond bij opslaan (backend) en bij tonen (frontend)."""
import asyncio
import re
from pathlib import Path

from helpers import SITE_A, auth

FRONTEND = Path(__file__).resolve().parents[3] / "frontend" / "src"
PAYLOAD = "<p>Hello</p><img src=x onerror=alert(1)><script>alert(2)</script>"


def test_body_is_stored_without_handlers(client, tokens, db):
    r = client.post("/api/content", json={"title": "XSS", "body": PAYLOAD}, headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code in (200, 201), r.text
    stored = asyncio.run(db.content_items.find_one({"title": "XSS"}))
    assert "onerror" not in stored["body"] and "<script" not in stored["body"]
    assert "<p>Hello</p>" in stored["body"]


def test_update_cleans_body_too(client, tokens, db):
    from models.content import ContentItemUpdate
    assert "onerror" not in ContentItemUpdate(body=PAYLOAD).body


def test_embed_snippet_keeps_only_allowed_players():
    from services.video_embed import build_embed_html
    raw = '<iframe src="https://evil.example/x"></iframe><img src=x onerror=alert(1)>'
    out = build_embed_html({"raw": raw})
    assert "evil.example" not in out and "onerror" not in out
    yt = build_embed_html({"embed_url": "https://www.youtube.com/embed/abc"})
    assert "youtube.com/embed/abc" in yt
    assert build_embed_html({"embed_url": "javascript:alert(1)"}) == ""


def test_every_inner_html_in_the_frontend_is_sanitized():
    unsafe = []
    for path in FRONTEND.rglob("*.js"):
        text = path.read_text(encoding="utf-8")
        for m in re.finditer(r"dangerouslySetInnerHTML=\{\{\s*__html:\s*([^}]+)\}\}", text):
            if not re.match(r"(sanitize(Html|Embed)|formatMarkdown)\(", m.group(1).strip()):
                unsafe.append(f"{path.name}: {m.group(1).strip()}")
    assert not unsafe, unsafe


def test_markdown_escapes_before_formatting():
    src = (FRONTEND / "pages" / "EnterpriseAssistantPage.js").read_text()
    assert "return escapeHtml(text)" in src
