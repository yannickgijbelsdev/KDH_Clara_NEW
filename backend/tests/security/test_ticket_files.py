"""Punt 5: ticketbestanden alleen met een echte sessie, alleen onder de ticket-prefix,
en alleen als het bestand bij een ticket van de kijker hoort."""
import asyncio

import pytest

PATH = "clara-radio/tickets/abc.png"


@pytest.fixture
def ticket(db, monkeypatch):
    asyncio.run(db.support_tickets.insert_one({
        "id": "t1", "user_id": "admin-a",
        "messages": [{"attachments": [{"storage_path": PATH}]}],
    }))
    import routers.support_tickets as st
    monkeypatch.setattr(st, "s3_get_object", lambda path: (b"png-bytes", "image/png"))


def _get(client, path, token):
    return client.get(f"/api/support-tickets/files/{path}", params={"auth": token} if token else None)


def test_owner_reads_own_file(client, tokens, ticket):
    r = _get(client, PATH, tokens["admin_a"])
    assert r.status_code == 200 and r.content == b"png-bytes"


@pytest.mark.parametrize("who", ["two_factor", "ended_a", "blocked_a"])
def test_refuses_tokens_that_are_not_a_live_session(client, tokens, ticket, who):
    assert _get(client, PATH, tokens[who]).status_code in (401, 403)


def test_refuses_without_token(client, ticket):
    assert _get(client, PATH, None).status_code == 401


def test_other_user_cannot_read(client, tokens, ticket):
    assert _get(client, PATH, tokens["member_b"]).status_code == 403


@pytest.mark.parametrize("path", [
    "clara-radio/uploads/x.png",
    "media/site-a/photo.jpg",
    "clara-radio/tickets/../uploads/x.png",
])
def test_refuses_paths_outside_ticket_prefix(client, tokens, ticket, path):
    assert _get(client, path, tokens["network_admin"]).status_code == 404


def test_admin_cannot_read_file_that_belongs_to_no_ticket(client, tokens, ticket):
    assert _get(client, "clara-radio/tickets/other.png", tokens["network_admin"]).status_code == 403


def test_generic_file_route_is_gone(client, tokens):
    r = client.get(f"/api/files/{PATH}", params={"auth": tokens["network_admin"]})
    assert r.status_code == 404
