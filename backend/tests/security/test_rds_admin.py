"""Punt 6: RDS-output wissen en debuggen alleen voor admins, en wissen wordt gelogd."""
import asyncio

import pytest

from helpers import SITE_A, auth


def test_force_refresh_needs_login(client):
    assert client.post("/api/rds-builder/monitor/force-refresh").status_code == 401


def test_debug_needs_login(client):
    assert client.get("/api/rds-builder/debug/grk").status_code == 401


def test_force_refresh_refuses_non_admin(client, tokens):
    r = client.post("/api/rds-builder/monitor/force-refresh", headers=auth(tokens["editor_a"], SITE_A))
    assert r.status_code == 403


def test_debug_refuses_non_admin(client, tokens):
    assert client.get("/api/rds-builder/debug/grk", headers=auth(tokens["editor_a"], SITE_A)).status_code == 403


def test_admin_force_refresh_is_logged(client, tokens, db, monkeypatch):
    import routers.rds_builder as rb

    async def fake_refresh():
        return {"status": "success", "cleared_stale_caches": 0}
    monkeypatch.setattr(rb, "run_force_refresh", fake_refresh)
    r = client.post("/api/rds-builder/monitor/force-refresh", headers=auth(tokens["admin_a"], SITE_A))
    assert r.status_code == 200, r.text
    entry = asyncio.run(db.audit_logs.find_one({"action": "rds_force_refresh"}))
    assert entry and entry["user_id"] == "admin-a"
