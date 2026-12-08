"""Punt 10: geen afhankelijkheden met bekende kwetsbaarheden of zonder fix."""
import re
from pathlib import Path

REQ = Path(__file__).resolve().parents[2] / "requirements.txt"


def _pins():
    pins = {}
    for line in REQ.read_text().splitlines():
        m = re.match(r"([A-Za-z0-9_.\-]+)==(\S+)", line.strip())
        if m:
            pins[m.group(1).lower()] = m.group(2)
    return pins


def test_unfixable_packages_are_gone():
    pins = _pins()
    for name in ("python-jose", "ecdsa", "litellm", "emergentintegrations"):
        assert name not in pins, name


def test_minimum_versions_from_the_review():
    from packaging.version import Version
    minimum = {
        "pillow": "13.0.0", "filelock": "4.3.0", "aiohttp": "3.14.4", "pyjwt": "2.15.0",
        "starlette": "1.3.1", "pymongo": "4.6.3", "soupsieve": "4.0.0", "cryptography": "50.0.0",
        "weasyprint": "70.0", "black": "26.3.1", "dnspython": "2.9.2", "msgpack": "1.2.3",
        "oauthlib": "4.0.1", "fsspec": "2026.6.0", "httplib2": "0.32.0", "pygments": "2.20.0",
        "pytest": "9.0.3",
    }
    pins = _pins()
    low = {k: pins.get(k) for k, v in minimum.items() if not pins.get(k) or Version(pins[k]) < Version(v)}
    assert not low, low
