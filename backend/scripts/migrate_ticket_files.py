"""Copy support ticket attachments from the old Emergent store into Clara's S3 bucket.

Run once from the backend folder, while EMERGENT_LLM_KEY still works:

    python -m scripts.migrate_ticket_files            # copy everything
    python -m scripts.migrate_ticket_files --dry-run  # only count

Files that are already in the bucket are skipped, so it is safe to run again.
"""
import argparse
import asyncio
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from dotenv import load_dotenv  # noqa: E402

load_dotenv(Path(__file__).resolve().parent.parent / ".env")

from botocore.exceptions import ClientError  # noqa: E402

from database import db  # noqa: E402
from services.object_storage import _legacy_get, put_object  # noqa: E402
from services.s3_storage import S3_BUCKET, get_s3_client, is_s3_configured  # noqa: E402


async def stored_paths():
    paths = set()
    async for ticket in db.support_tickets.find({}, {"_id": 0, "messages.attachments.storage_path": 1}):
        for message in ticket.get("messages") or []:
            for attachment in message.get("attachments") or []:
                path = attachment.get("storage_path")
                if path and path.startswith("clara-radio/"):
                    paths.add(path)
    return sorted(paths)


def in_bucket(path):
    try:
        get_s3_client().head_object(Bucket=S3_BUCKET, Key=path)
        return True
    except ClientError:
        return False


async def main(dry_run):
    if not is_s3_configured():
        sys.exit("S3 is not configured (S3_ACCESS_KEY, S3_SECRET_KEY, S3_ENDPOINT, S3_BUCKET).")
    paths = await stored_paths()
    copied = skipped = failed = 0
    for path in paths:
        if await asyncio.to_thread(in_bucket, path):
            skipped += 1
            continue
        if dry_run:
            copied += 1
            continue
        try:
            data, content_type = await asyncio.to_thread(_legacy_get, path)
            await asyncio.to_thread(put_object, path, data, content_type)
            copied += 1
        except Exception as exc:
            failed += 1
            print(f"failed  {path}: {exc}")
    verb = "to copy" if dry_run else "copied"
    print(f"{len(paths)} attachments: {copied} {verb}, {skipped} already in the bucket, {failed} failed")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true")
    asyncio.run(main(parser.parse_args().dry_run))
