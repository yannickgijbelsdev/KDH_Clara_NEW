"""Elke route vraagt een sessie, of staat bewust op de publieke lijst."""
import inspect

import pytest
from fastapi.routing import APIRoute

import server
from helpers import all_routes
from public_routes import PUBLIC_ROUTES
from services.auth import get_current_user

# Public routes that check a token of their own inside the handler.
CHECKS_OWN_TOKEN = {
    "/api/support-tickets/files/{storage_path:path}": "validate_query_token",
    "/api/chat/files/{filename}": "validate_query_token",
    "/api/occurrences/{occurrence_id}/print": "validate_query_token",
    "/api/shows/{show_id}/rundown/print": "validate_query_token",
}


def _depends_on_login(route):
    stack = list(route.dependant.dependencies)
    while stack:
        dep = stack.pop()
        if dep.call is get_current_user:
            return True
        stack.extend(dep.dependencies)
    return False


def _routes():
    for r in all_routes(server.app):
        yield r.path, getattr(r, "route", r)


def test_every_route_needs_login_or_is_listed_as_public():
    unlisted = sorted(
        path for path, route in _routes()
        if (not isinstance(route, APIRoute) or not _depends_on_login(route)) and path not in PUBLIC_ROUTES
    )
    assert not unlisted, "Routes without login that are not on the public list:\n" + "\n".join(unlisted)


def test_public_list_has_no_stale_entries():
    open_paths = {path for path, route in _routes() if not isinstance(route, APIRoute) or not _depends_on_login(route)}
    stale = sorted(PUBLIC_ROUTES - open_paths)
    assert not stale, f"On the public list but no longer public (remove them): {stale}"


@pytest.mark.parametrize("path,check", sorted(CHECKS_OWN_TOKEN.items()))
def test_public_routes_with_their_own_token_check_it(path, check):
    endpoints = [route.endpoint for p, route in _routes() if p == path]
    assert endpoints, path
    assert all(check in inspect.getsource(e) for e in endpoints), path


def test_every_websocket_uses_the_shared_check():
    for path, route in _routes():
        if path.startswith(("/ws/", "/api/ws/")):
            assert "authenticate_websocket" in inspect.getsource(route.endpoint), path


@pytest.mark.parametrize("path", ["/api/occurrences/x/print", "/api/shows/x/rundown/print"])
def test_print_views_refuse_two_factor_token(client, tokens, path):
    assert client.get(path, params={"token": tokens["two_factor"]}).status_code == 401
