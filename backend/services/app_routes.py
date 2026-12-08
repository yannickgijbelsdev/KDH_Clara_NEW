"""Every route of the app, also those inside included routers.

Newer FastAPI versions include routers lazily, so `app.routes` only lists
the top level. Code that lists endpoints (API Explorer, the site endpoint
overview, the route tests) goes through here.
"""
from dataclasses import dataclass
from typing import Any


@dataclass
class AppRoute:
    path: str
    methods: set
    route: Any  # the original APIRoute / APIWebSocketRoute

    def __getattr__(self, name):
        return getattr(self.route, name)


def iter_app_routes(app):
    try:
        from fastapi.routing import iter_route_contexts
    except ImportError:
        for route in app.routes:
            yield AppRoute(getattr(route, "path", ""), set(getattr(route, "methods", None) or ()), route)
        return
    for ctx in iter_route_contexts(app.routes):
        yield AppRoute(ctx.path, set(ctx.methods or ()), ctx.route)
