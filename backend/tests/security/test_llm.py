"""De AI-module praat rechtstreeks met de providers (geen proxybibliotheek meer)."""
import asyncio
import json

import httpx
import pytest

from services import llm


def _fake(monkeypatch, reply):
    seen = []

    def handler(request):
        seen.append((str(request.url), dict(request.headers), json.loads(request.content)))
        return httpx.Response(200, json=reply)
    monkeypatch.setattr(llm, "_client", lambda: httpx.AsyncClient(transport=httpx.MockTransport(handler)))
    return seen


def test_anthropic_keeps_history(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "k")
    seen = _fake(monkeypatch, {"content": [{"type": "text", "text": "hi"}]})
    chat = llm.LlmChat(system_message="sys").with_model("anthropic", "claude-x")
    assert asyncio.run(chat.send_message(llm.UserMessage("one"))) == "hi"
    asyncio.run(chat.send_message(llm.UserMessage("two")))
    url, headers, body = seen[-1]
    assert url.startswith("https://api.anthropic.com/") and headers["x-api-key"] == "k"
    assert body["system"] == "sys" and [m["role"] for m in body["messages"]] == ["user", "assistant", "user"]


def test_openai(monkeypatch):
    monkeypatch.setenv("OPENAI_API_KEY", "k")
    seen = _fake(monkeypatch, {"choices": [{"message": {"content": "ok"}}]})
    chat = llm.LlmChat(system_message="sys").with_model("openai", "gpt-x")
    assert asyncio.run(chat.send_message(llm.UserMessage("q"))) == "ok"
    assert seen[0][2]["messages"][0] == {"role": "system", "content": "sys"}


def test_missing_key(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    with pytest.raises(RuntimeError):
        asyncio.run(llm.LlmChat().with_model("gemini", "g").send_message(llm.UserMessage("q")))
