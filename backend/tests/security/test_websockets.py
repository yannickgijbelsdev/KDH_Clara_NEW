"""Punt 4: elke websocket weigert 2FA-tokens, beëindigde sessies en geblokkeerde gebruikers."""
import pytest
from starlette.websockets import WebSocketDisconnect

SOCKETS = [
    "/ws/rundown/occ-1",
    "/ws/show/show-1",
    "/ws/liveblog/content-1",
    "/ws/inbox",
    "/ws/team-calls",
    "/ws/call/room-1?role=host",
]
REFUSED = ["two_factor", "ended_a", "blocked_a"]


def _close_code(client, path, token):
    sep = "&" if "?" in path else "?"
    try:
        with client.websocket_connect(f"{path}{sep}token={token}") as ws:
            ws.receive_text()
    except WebSocketDisconnect as exc:
        return exc.code
    return None


@pytest.mark.parametrize("who", REFUSED)
@pytest.mark.parametrize("path", SOCKETS)
def test_socket_refuses(client, tokens, path, who):
    assert _close_code(client, path, tokens[who]) == 4001


@pytest.mark.parametrize("path", SOCKETS)
def test_socket_refuses_missing_token(client, path):
    assert _close_code(client, path, "") == 4001


def test_valid_session_gets_past_auth(client, tokens):
    # The rundown socket then looks the occurrence up: 4004, not 4001.
    assert _close_code(client, "/ws/rundown/occ-1", tokens["admin_a"]) == 4004
