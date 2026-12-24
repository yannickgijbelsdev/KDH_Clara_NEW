"""An uploaded SVG is a document: opened as a page it could run scripts on our
own origin. The upload scan only knows a list of event handlers, so every SVG
goes out with a sandbox policy."""
import services.s3_storage as s3

SVG = b'<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9" onpointermove="alert(1)"/></svg>'


def _bytes_from(monkeypatch, data):
    async def _get(key):
        return data

    monkeypatch.setattr(s3, "is_s3_configured", lambda: True)
    monkeypatch.setattr(s3, "get_file_from_s3", _get)


def test_uploaded_svg_is_sandboxed(client, db, monkeypatch):
    _bytes_from(monkeypatch, SVG)
    r = client.get("/api/uploads/editor-files/raw/editor/x.svg")
    assert r.status_code == 200 and r.content == SVG
    csp = r.headers["content-security-policy"]
    assert "sandbox" in csp and "allow-scripts" not in csp and "script-src" not in csp


def test_other_images_and_api_answers_keep_the_normal_policy(client, db, monkeypatch):
    _bytes_from(monkeypatch, b"\x89PNG\r\n")
    r = client.get("/api/uploads/editor-files/raw/editor/x.png")
    assert r.status_code == 200 and "sandbox" not in r.headers["content-security-policy"]
    assert "sandbox" not in client.get("/api/health").headers["content-security-policy"]
