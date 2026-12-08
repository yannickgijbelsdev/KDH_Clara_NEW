SITE_A = "site-a"
SITE_B = "site-b"
SITE_C = "site-c"  # another environment


def auth(token, site=None):
    headers = {"Authorization": f"Bearer {token}"}
    if site:
        headers["X-Main-Site-ID"] = site
    return headers


def all_routes(app):
    """Every route, also those inside included routers (newer FastAPI
    includes routers lazily, so app.routes only lists the top level)."""
    try:
        from fastapi.routing import iter_route_contexts
    except ImportError:
        return list(app.routes)
    # A RouteContext carries the full path (prefix included), methods and endpoint.
    return list(iter_route_contexts(app.routes))
