"""Reply URLs handed to Microsoft and others are https behind the proxy."""
from starlette.requests import Request

from services.public_url import public_base


def _req(headers, scheme="http", server=("clr.koodh.com", 80)):
    return Request({"type": "http", "scheme": scheme, "server": server, "path": "/", "query_string": b"",
                    "headers": [(k.lower().encode(), v.encode()) for k, v in headers.items()]})


def test_proxy_http_becomes_https(monkeypatch):
    monkeypatch.delenv("PUBLIC_API_BASE", raising=False)
    monkeypatch.delenv("REACT_APP_BACKEND_URL", raising=False)
    assert public_base(_req({"host": "clr.koodh.com"})) == "https://clr.koodh.com"
    assert public_base(_req({"host": "internal:8001", "x-forwarded-host": "clr.koodh.com", "x-forwarded-proto": "http"})) == "https://clr.koodh.com"
    assert public_base(_req({"host": "localhost:8001"})) == "http://localhost:8001"


def test_configured_base_wins_but_is_made_https(monkeypatch):
    monkeypatch.setenv("REACT_APP_BACKEND_URL", "http://clr.koodh.com/")
    assert public_base(_req({"host": "x"})) == "https://clr.koodh.com"


def test_graph_status_shows_https_reply_url(client, tokens, db, monkeypatch):
    import asyncio
    from helpers import auth
    monkeypatch.delenv("PUBLIC_API_BASE", raising=False)
    monkeypatch.delenv("REACT_APP_BACKEND_URL", raising=False)
    asyncio.run(db.users.update_one({"id": "net-admin"}, {"$set": {"is_system_admin": True}}))
    r = client.get("/api/notifications/graph/status", headers={**auth(tokens["network_admin"]), "x-forwarded-host": "clr.koodh.com"})
    assert r.json()["redirect_uri"] == "https://clr.koodh.com/api/notifications/graph/callback"
