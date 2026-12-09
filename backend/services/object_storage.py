"""File storage for support ticket attachments and recordings.

Files live in Clara's own S3 bucket, under the same `clara-radio/...` keys
they always had. Attachments uploaded before the move sit in the old
Emergent store; while EMERGENT_LLM_KEY is still set, a file that is not in
the bucket yet is fetched from there once and copied over. Run
`scripts/migrate_ticket_files.py` to move them all in one go.
"""
import logging
import os
import uuid

import requests
from botocore.exceptions import ClientError

from services.s3_storage import S3_BUCKET, get_s3_client, is_s3_configured

logger = logging.getLogger(__name__)

APP_NAME = "clara-radio"

LEGACY_URL = "https://integrations.emergentagent.com/objstore/api/v1/storage"
_legacy_key = None


def _legacy_get(path: str) -> tuple:
    global _legacy_key
    emergent_key = os.environ.get("EMERGENT_LLM_KEY")
    if not emergent_key:
        raise FileNotFoundError(path)
    if not _legacy_key:
        resp = requests.post(f"{LEGACY_URL}/init", json={"emergent_key": emergent_key}, timeout=30)
        resp.raise_for_status()
        _legacy_key = resp.json()["storage_key"]
    resp = requests.get(f"{LEGACY_URL}/objects/{path}", headers={"X-Storage-Key": _legacy_key}, timeout=60)
    if resp.status_code == 404:
        raise FileNotFoundError(path)
    resp.raise_for_status()
    return resp.content, resp.headers.get("Content-Type", "application/octet-stream")


def put_object(path: str, data: bytes, content_type: str) -> dict:
    """Store a file. Returns {"path": ..., "size": ...}."""
    if not is_s3_configured():
        raise RuntimeError("S3 storage is not configured")
    get_s3_client().put_object(Bucket=S3_BUCKET, Key=path, Body=data, ContentType=content_type)
    return {"path": path, "size": len(data)}


def get_object(path: str) -> tuple:
    """Read a file. Returns (content_bytes, content_type)."""
    if is_s3_configured():
        try:
            obj = get_s3_client().get_object(Bucket=S3_BUCKET, Key=path)
            return obj["Body"].read(), obj.get("ContentType") or "application/octet-stream"
        except ClientError as e:
            if e.response.get("Error", {}).get("Code") not in ("NoSuchKey", "404"):
                raise
    data, content_type = _legacy_get(path)
    if is_s3_configured():
        try:
            put_object(path, data, content_type)
        except Exception as e:  # serving the file matters more than copying it
            logger.warning("Could not copy %s into the bucket: %s", path, e)
    return data, content_type


def delete_object(path: str) -> None:
    """Remove a file for good (missing files are fine)."""
    if not is_s3_configured():
        raise RuntimeError("S3 storage is not configured")
    get_s3_client().delete_object(Bucket=S3_BUCKET, Key=path)


def upload_file(data: bytes, filename: str, content_type: str, folder: str = "uploads") -> dict:
    """Upload a file and return storage metadata."""
    ext = filename.rsplit(".", 1)[-1] if "." in filename else "bin"
    file_id = str(uuid.uuid4())
    path = f"{APP_NAME}/{folder}/{file_id}.{ext}"
    result = put_object(path, data, content_type)
    return {
        "file_id": file_id,
        "storage_path": result["path"],
        "original_filename": filename,
        "content_type": content_type,
        "size": result.get("size", len(data)),
    }
