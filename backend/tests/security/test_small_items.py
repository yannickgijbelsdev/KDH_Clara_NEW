"""Punt 11: CORS, API-docs, XML-parsing, upload-extensie."""
import os
import subprocess
import sys
from pathlib import Path

import pytest

BACKEND = Path(__file__).resolve().parents[2]


def _start(env_extra):
    env = {**os.environ, "MONGO_URL": "mongodb://localhost:1", "DB_NAME": "t", "JWT_SECRET": "x", **env_extra}
    code = "import server"
    return subprocess.run([sys.executable, "-c", code], cwd=BACKEND, env=env, capture_output=True, text=True, timeout=180)


def test_app_refuses_to_start_without_cors_origins():
    env = {"CORS_ORIGINS": "", "CORS_ORIGIN_REGEX": ""}
    result = _start(env)
    assert result.returncode != 0 and "CORS_ORIGINS" in result.stderr


def test_app_refuses_wildcard_cors():
    result = _start({"CORS_ORIGINS": "*", "CORS_ORIGIN_REGEX": ""})
    assert result.returncode != 0 and "CORS_ORIGINS" in result.stderr


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_api_docs_are_off_by_default(client, path):
    assert client.get(path).status_code == 404


def test_xml_parsers_refuse_entities():
    from routers.xml_imports import _parse_xml
    bomb = b'<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;">]><x>&b;</x>'
    assert _parse_xml(bomb)["error"]
    for module in ("routers/xml_imports.py", "services/shoutcast.py"):
        src = (BACKEND / module).read_text()
        assert "defusedxml" in src and "xml.etree" not in src.split("defusedxml")[0].split("\n")[-1]


def test_public_upload_extension_follows_checked_type():
    from fastapi import HTTPException
    from routers.sites import _checked_extension
    assert _checked_extension("image/png", b"\x89PNG\r\n\x1a\n" + b"0" * 64) == "png"
    with pytest.raises(HTTPException):
        _checked_extension("text/html", b"<html>")
    src = (BACKEND / "routers/sites.py").read_text()
    assert 'file.filename.split(".")' not in src
