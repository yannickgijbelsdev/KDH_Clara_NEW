"""Security tests run the real FastAPI app in-process against an in-memory
MongoDB, so they need no server, no network and no real credentials.

Every test gets a fresh database with two sites (A and B) and these people:
network admin, site A admin, site A editor (a role that may only create
content), site B member, a blocked user on site A, and a user whose session
was ended. `tokens` holds a valid access token for each of them.
"""
import os
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))

os.environ.setdefault("MONGO_URL", "mongodb://localhost:27017")
os.environ.setdefault("DB_NAME", "clara_security_tests")
os.environ.setdefault("JWT_SECRET", uuid.uuid4().hex)
os.environ.setdefault("CORS_ORIGINS", "http://localhost:3000")

import mongomock_motor  # noqa: E402

import database  # noqa: E402

database.client = mongomock_motor.AsyncMongoMockClient()
database.db = database.client[os.environ["DB_NAME"]]

import server  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402
from services.auth import create_token  # noqa: E402

from helpers import SITE_A, SITE_B, SITE_C  # noqa: E402


def _user(uid, **extra):
    return {
        "id": uid,
        "email": f"{uid}@example.test",
        "name": uid.replace("-", " ").title(),
        "role": "viewer",
        "totp_enabled": True,
        "totp_secret": "JBSWY3DPEHPK3PXP",
        "created_at": "2026-01-01T00:00:00+00:00",
        **extra,
    }


PEOPLE = {
    "network_admin": _user("net-admin", role="admin", is_network_admin=True),
    "admin_a": _user("admin-a", role="editor"),
    "editor_a": _user("editor-a", role="viewer"),
    "member_b": _user("member-b", role="editor"),
    "blocked_a": _user("blocked-a", role="editor", is_blocked=True),
    "ended_a": _user("ended-a", role="editor"),
}


async def _reset(db):
    from middleware import site_access
    site_access._cache.clear()
    from services import redis_cache
    redis_cache._mem_cache.clear()
    for name in await db.list_collection_names():
        await db[name].delete_many({})
    # Sites A and B live in the Production environment; the network admin is
    # environment admin there. Site C is in another environment.
    await db.environments.insert_many([
        {"id": "env-prod", "name": "Production", "slug": "production", "is_default": True},
        {"id": "env-other", "name": "Other", "slug": "other"},
    ])
    await db.environment_admins.insert_one({"id": "ea-1", "environment_id": "env-prod", "user_id": "net-admin"})
    await db.main_sites.insert_many([
        {"id": SITE_A, "slug": "site-a", "name": "Site A", "enabled_features": [], "environment_id": "env-prod"},
        {"id": SITE_B, "slug": "site-b", "name": "Site B", "enabled_features": [], "environment_id": "env-prod"},
        {"id": SITE_C, "slug": "site-c", "name": "Site C", "enabled_features": [], "environment_id": "env-other"},
    ])
    await db.users.insert_many([dict(p) for p in PEOPLE.values()])
    await db.main_site_users.insert_many([
        {"user_id": "admin-a", "main_site_id": SITE_A, "role": "admin"},
        {"user_id": "editor-a", "main_site_id": SITE_A, "role": "writer"},
        {"user_id": "blocked-a", "main_site_id": SITE_A, "role": "editor"},
        {"user_id": "ended-a", "main_site_id": SITE_A, "role": "editor"},
        {"user_id": "member-b", "main_site_id": SITE_B, "role": "editor"},
    ])
    # A role that may only create content: nothing else, no admin rights.
    await db.roles.insert_one({
        "main_site_id": SITE_A, "slug": "writer", "name": "Writer",
        "permissions": {"content_library": {"view": False, "create": True, "edit": False, "delete": False}},
    })


def _session(db_sync, user_id, active=True):
    sid = str(uuid.uuid4())
    db_sync.append({
        "id": sid, "user_id": user_id, "active": active,
        "expires_at": (datetime.now(timezone.utc) + timedelta(hours=4)).isoformat(),
        "started_at": datetime.now(timezone.utc).isoformat(),
    })
    return sid


@pytest.fixture
def db():
    return database.db


@pytest.fixture
def client(db):
    import asyncio

    asyncio.run(_reset(db))
    # No context manager: the startup hooks (schedulers, migrations) stay off.
    return TestClient(server.app)


@pytest.fixture
def tokens(client, db):
    import asyncio

    sessions = []
    out = {}
    for key, person in PEOPLE.items():
        sid = _session(sessions, person["id"], active=(key != "ended_a"))
        out[key], _ = create_token(person["id"], session_id=sid)
    asyncio.run(db.sessions.insert_many(sessions))
    # The temporary token /auth/login hands out after the password, before 2FA.
    out["two_factor"], _ = create_token(PEOPLE["admin_a"]["id"], expires_minutes=5, purpose="2fa")
    return out

