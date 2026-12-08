"""SSRF protection for server-side requests to user-supplied URLs."""
import asyncio
import ipaddress
import socket
from urllib.parse import urlparse


class UnsafeURLError(ValueError):
    pass


async def assert_public_url(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise UnsafeURLError("Only http(s) URLs are allowed")
    try:
        infos = await asyncio.to_thread(socket.getaddrinfo, parsed.hostname, None)
    except socket.gaierror:
        raise UnsafeURLError(f"Cannot resolve host {parsed.hostname}")
    for info in infos:
        ip = ipaddress.ip_address(info[4][0].split("%")[0])
        if not ip.is_global or ip.is_multicast:
            raise UnsafeURLError("Requests to internal/private addresses are blocked")


async def ssrf_request_hook(request) -> None:
    """httpx event hook: validates every request, including redirect hops."""
    await assert_public_url(str(request.url))
