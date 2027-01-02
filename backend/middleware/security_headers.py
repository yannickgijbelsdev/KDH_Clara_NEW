"""
Security Headers Middleware (Zero Trust hardening).

Adds standards-based browser security headers to every response:
- Strict-Transport-Security (HSTS) — force HTTPS for 1 year, include subdomains
- X-Content-Type-Options: nosniff
- X-Frame-Options: SAMEORIGIN (defense-in-depth alongside CSP frame-ancestors)
- Referrer-Policy: strict-origin-when-cross-origin
- Permissions-Policy: deny dangerous APIs by default
- Content-Security-Policy: strict policy with allow-list
- Cross-Origin-Opener-Policy + Cross-Origin-Resource-Policy

Skips static asset / media file responses (they need permissive CORP).
"""
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response
import os

# Read additional CSP sources from env so the app can be deployed behind
# different domains without code changes.
_EXTRA_CONNECT = os.environ.get("CSP_EXTRA_CONNECT", "")
_EXTRA_IMG = os.environ.get("CSP_EXTRA_IMG", "")
_EXTRA_FRAME = os.environ.get("CSP_EXTRA_FRAME", "")

# Build a CSP that supports React (inline styles), websockets and S3.
_CSP_POLICY = "; ".join([
    "default-src 'self'",
    # 'unsafe-inline' for styles is required by many UI libs. Scripts: the few
    # backend HTML pages (OAuth pop-ups, print view) use small inline scripts; no eval.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdnjs.cloudflare.com",
    "script-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com",
    "font-src 'self' data: https://fonts.gstatic.com https://cdnjs.cloudflare.com",
    f"img-src 'self' data: blob: https: {_EXTRA_IMG}".strip(),
    f"connect-src 'self' https: wss: ws: {_EXTRA_CONNECT}".strip(),
    "media-src 'self' blob: https:",
    f"frame-src 'self' https: {_EXTRA_FRAME}".strip(),
    "frame-ancestors 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
])

_PERMISSIONS_POLICY = ", ".join([
    "accelerometer=()",
    "autoplay=(self)",
    "camera=(self)",
    "clipboard-write=(self)",
    "display-capture=()",
    "fullscreen=(self)",
    "geolocation=()",
    "gyroscope=()",
    "magnetometer=()",
    "microphone=(self)",
    "midi=()",
    "payment=(self)",
    "usb=()",
])


# Uploaded SVG (and any HTML/XML that ends up in the upload folders) can carry
# scripts. As <img> that is harmless, but opened as a page it would run on our
# own origin. The sandbox stops that; showing the picture keeps working.
_UPLOADED_DOCUMENT_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox"
_UPLOAD_PATHS = ("/uploads/", "/api/uploads/", "/api/files/")
_ACTIVE_TYPES = ("text/html", "application/xhtml+xml", "text/xml", "application/xml")


def _is_uploaded_document(path: str, content_type: str) -> bool:
    kind = content_type.split(";")[0].strip().lower()
    return kind == "image/svg+xml" or (kind in _ACTIVE_TYPES and path.startswith(_UPLOAD_PATHS))


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        try:
            response: Response = await call_next(request)
        except RuntimeError as e:
            # Client disconnected before the response was produced (BaseHTTPMiddleware quirk).
            if str(e) == "No response returned." and await request.is_disconnected():
                return Response(status_code=499)
            raise

        # Skip CSP on file streaming endpoints — they often need cross-origin
        path = request.url.path
        is_file = path.startswith("/uploads/")

        # Public embed endpoints — external sites (grk.fm, mfy.fm, WordPress
        # widgets) load these as <img src>/<script>/<fetch> from a different
        # registrable domain. CORP: same-site blocks the browser from
        # consuming the response → broken images in schedule rows / hero.
        # Set CORP: cross-origin explicitly for these public endpoints.
        is_public_embed = (
            path.startswith("/api/rds/")
            or path.startswith("/api/public/")
            or path.startswith("/api/widgets/")
        )

        response.headers.setdefault(
            "Strict-Transport-Security",
            "max-age=31536000; includeSubDomains; preload",
        )
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "SAMEORIGIN")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", _PERMISSIONS_POLICY)
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        # Animated featured image page and the live video player: websites show them in
        # an iframe. They send their own strict CSP (with frame-ancestors *), so no SAMEORIGIN here.
        if (path.startswith("/api/news/articles/") and path.endswith("/image")) or path.startswith("/api/videos/watch/"):
            if "X-Frame-Options" in response.headers:
                del response.headers["X-Frame-Options"]
            response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
            if "server" in response.headers:
                del response.headers["server"]
            return response
        if is_public_embed:
            # Public API consumed by external sites — must be cross-origin
            # loadable. Overwrite any upstream default so we never regress.
            response.headers["Cross-Origin-Resource-Policy"] = "cross-origin"
        elif not is_file:
            response.headers.setdefault("Cross-Origin-Resource-Policy", "same-site")
            response.headers.setdefault("Content-Security-Policy", _CSP_POLICY)

        if _is_uploaded_document(path, response.headers.get("content-type", "")):
            response.headers["Content-Security-Policy"] = _UPLOADED_DOCUMENT_CSP

        # Remove server identification
        if "server" in response.headers:
            del response.headers["server"]
        return response
