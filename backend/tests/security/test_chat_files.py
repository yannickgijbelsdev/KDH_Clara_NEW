"""Punt 9: oude chatbestanden alleen voor wie het gesprek mag zien."""
import asyncio
import os

import pytest

from helpers import SITE_A

NAME = "0b1c2d3e-4f50-6172-8394-a5b6c7d8e9f0.png"


@pytest.fixture
def chat_file(db):
    import routers.chat as chat
    os.makedirs(chat.UPLOAD_DIR, exist_ok=True)
    with open(os.path.join(chat.UPLOAD_DIR, NAME), "wb") as fh:
        fh.write(b"img")
    asyncio.run(db.chat_threads.insert_one({"id": "th1", "type": "team", "main_site_id": SITE_A}))
    asyncio.run(db.chat_messages.insert_one({"id": "m1", "thread_id": "th1", "attachment_url": f"/api/chat/files/{NAME}"}))
    yield
    os.remove(os.path.join(chat.UPLOAD_DIR, NAME))


def test_needs_login(client, chat_file):
    assert client.get(f"/api/chat/files/{NAME}").status_code == 401


def test_two_factor_token_refused(client, tokens, chat_file):
    assert client.get(f"/api/chat/files/{NAME}", params={"auth": tokens["two_factor"]}).status_code == 401


def test_member_of_the_site_gets_it(client, tokens, chat_file):
    r = client.get(f"/api/chat/files/{NAME}", params={"auth": tokens["editor_a"]})
    assert r.status_code == 200 and r.content == b"img"


def test_outsider_is_refused(client, tokens, chat_file):
    assert client.get(f"/api/chat/files/{NAME}", params={"auth": tokens["member_b"]}).status_code == 403
