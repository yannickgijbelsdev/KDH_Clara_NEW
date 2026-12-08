"""The public address of this Clara server, as people and other services see it.

Behind the reverse proxy requests arrive as plain http, so request.base_url
says http://… even though the site is https. Microsoft (and others) refuse
http reply URLs, so: use the configured base when there is one, otherwise the
forwarded host/scheme, and always https except for local development.
"""
import os
from urllib.parse import urlparse

from fastapi import Request

LOCAL = {"localhost", "127.0.0.1", "::1", "testserver"}


def public_base(request: Request) -> str:
    base = os.environ.get("PUBLIC_API_BASE") or os.environ.get("REACT_APP_BACKEND_URL") or ""
    if not base:
        host = (request.headers.get("x-forwarded-host") or request.headers.get("host") or request.url.netloc).split(",")[0].strip()
        proto = (request.headers.get("x-forwarded-proto") or request.url.scheme).split(",")[0].strip()
        base = f"{proto}://{host}"
    parsed = urlparse(base)
    if parsed.scheme == "http" and (parsed.hostname or "") not in LOCAL and not (parsed.hostname or "").endswith(".localhost"):
        base = "https://" + base[len("http://"):]
    return base.rstrip("/")
