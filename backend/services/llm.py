"""Chat with an AI model from Anthropic, OpenAI or Gemini.

A chat keeps its own history, so follow-up messages in the same session
see what was said before. The API keys come from the environment:
ANTHROPIC_API_KEY, OPENAI_API_KEY and GEMINI_API_KEY. The providers are
called directly over HTTPS; no SDK or proxy library in between.
"""
import os
from dataclasses import dataclass

import httpx

KEY_ENV = {
    "anthropic": "ANTHROPIC_API_KEY",
    "openai": "OPENAI_API_KEY",
    "gemini": "GEMINI_API_KEY",
}
TIMEOUT = httpx.Timeout(120.0, connect=10.0)


def is_configured(provider: str) -> bool:
    env = KEY_ENV.get((provider or "").lower())
    return bool(env and os.environ.get(env))


@dataclass
class UserMessage:
    text: str


async def _anthropic(client, key, model, system, history):
    body = {"model": model, "max_tokens": 4096, "messages": history}
    if system:
        body["system"] = system
    resp = await client.post(
        "https://api.anthropic.com/v1/messages",
        headers={"x-api-key": key, "anthropic-version": "2023-06-01"},
        json=body,
    )
    resp.raise_for_status()
    return "".join(b.get("text", "") for b in resp.json().get("content", []) if b.get("type") == "text")


async def _openai(client, key, model, system, history):
    messages = ([{"role": "system", "content": system}] if system else []) + history
    resp = await client.post(
        "https://api.openai.com/v1/chat/completions",
        headers={"Authorization": f"Bearer {key}"},
        json={"model": model, "messages": messages},
    )
    resp.raise_for_status()
    return resp.json()["choices"][0]["message"]["content"] or ""


async def _gemini(client, key, model, system, history):
    contents = [
        {"role": "model" if m["role"] == "assistant" else "user", "parts": [{"text": m["content"]}]}
        for m in history
    ]
    body = {"contents": contents}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    resp = await client.post(
        f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent",
        headers={"x-goog-api-key": key},
        json=body,
    )
    resp.raise_for_status()
    parts = resp.json()["candidates"][0]["content"].get("parts", [])
    return "".join(p.get("text", "") for p in parts)


CALLS = {"anthropic": _anthropic, "openai": _openai, "gemini": _gemini}


def _client():
    return httpx.AsyncClient(timeout=TIMEOUT)


class LlmChat:
    def __init__(self, session_id: str = "", system_message: str = "", api_key: str = None):
        self.session_id = session_id
        self.provider = "anthropic"
        self.model = "claude-sonnet-4-5-20250929"
        self.system = system_message or ""
        self._api_key = api_key
        self._history = []

    def with_model(self, provider: str, model: str) -> "LlmChat":
        self.provider = (provider or "anthropic").lower()
        self.model = model
        return self

    async def send_message(self, message: UserMessage) -> str:
        call = CALLS.get(self.provider)
        if not call:
            raise RuntimeError(f"Unknown AI provider: {self.provider}")
        env = KEY_ENV[self.provider]
        api_key = self._api_key or os.environ.get(env)
        if not api_key:
            raise RuntimeError(f"{env} is not set")

        history = self._history + [{"role": "user", "content": message.text}]
        async with _client() as client:
            text = await call(client, api_key, self.model, self.system, history)
        self._history = history + [{"role": "assistant", "content": text}]
        return text
