"""MCP-connectors: tokens verlopen, en het token in het URL-pad komt niet in de logs."""
import asyncio
import logging
from datetime import datetime, timedelta, timezone

import pytest

from helpers import auth

INIT = {"jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}}


def _create(client, tokens, **body):
    r = client.post("/api/mcp/tokens", json={"name": "Test", **body}, headers=auth(tokens["admin_a"]))
    assert r.status_code == 200, r.text
    return r.json()


def test_new_connector_expires(client, tokens):
    made = _create(client, tokens, days=30)
    expires = datetime.fromisoformat(made["expires_at"])
    assert timedelta(days=29) < expires - datetime.now(timezone.utc) <= timedelta(days=30)


def test_unknown_lifetime_falls_back_to_default(client, tokens):
    made = _create(client, tokens, days=9999)
    assert datetime.fromisoformat(made["expires_at"]) - datetime.now(timezone.utc) <= timedelta(days=90)


def test_expired_connector_is_refused(client, tokens, db):
    made = _create(client, tokens)
    ok = client.post("/api/mcp", json=INIT, headers={"Authorization": f"Bearer {made['token']}"})
    assert ok.status_code == 200, ok.text
    past = (datetime.now(timezone.utc) - timedelta(minutes=1)).isoformat()
    asyncio.run(db.mcp_tokens.update_one({"id": made["id"]}, {"$set": {"expires_at": past}}))
    for r in (client.post("/api/mcp", json=INIT, headers={"Authorization": f"Bearer {made['token']}"}),
              client.post(f"/api/mcp/c/{made['token']}", json=INIT)):
        assert r.status_code == 401, r.text


def test_old_connectors_get_an_expiry_on_first_use(client, tokens, db):
    made = _create(client, tokens)
    asyncio.run(db.mcp_tokens.update_one({"id": made["id"]}, {"$unset": {"expires_at": ""}}))
    assert client.post("/api/mcp", json=INIT, headers={"Authorization": f"Bearer {made['token']}"}).status_code == 200
    assert asyncio.run(db.mcp_tokens.find_one({"id": made["id"]})).get("expires_at")


def test_token_in_path_is_masked_in_access_log():
    import server
    record = logging.LogRecord("uvicorn.access", logging.INFO, "", 0, '%s - "%s %s HTTP/%s" %d',
                               ("1.2.3.4", "POST", "/api/mcp/c/clr_SECRETsecret123", "1.1", 200), None)
    for f in logging.getLogger("uvicorn.access").filters:
        f.filter(record)
    assert "SECRET" not in record.getMessage() and "/api/mcp/c/clr_" in record.getMessage()
