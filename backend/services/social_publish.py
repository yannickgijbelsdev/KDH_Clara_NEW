"""Publishing to Facebook Pages, Instagram business accounts and LinkedIn Pages.

Tokens are stored encrypted on `db.social_accounts`. Every function here takes a
decrypted account dict and returns the remote post id + permalink, or raises
SocialPublishError with a message that can be shown to the editor.
"""
import asyncio
import logging
import os
from datetime import datetime, timedelta, timezone
from typing import Optional
from urllib.parse import quote

import httpx

from database import db
from services.security.encryption import decrypt, encrypt

log = logging.getLogger(__name__)

GRAPH_VERSION = os.environ.get("META_GRAPH_VERSION", "v26.0")
GRAPH = f"https://graph.facebook.com/{GRAPH_VERSION}"
LINKEDIN_API = "https://api.linkedin.com/rest"
LINKEDIN_VERSION = os.environ.get("LINKEDIN_API_VERSION", "202607")

TIMEOUT = httpx.Timeout(30.0, connect=10.0)


class SocialPublishError(Exception):
    pass


def _graph_error(resp: httpx.Response) -> str:
    try:
        err = resp.json().get("error") or {}
        return err.get("error_user_msg") or err.get("message") or resp.text[:300]
    except Exception:
        return resp.text[:300]


def _li_headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "LinkedIn-Version": LINKEDIN_VERSION,
        "X-Restli-Protocol-Version": "2.0.0",
        "Content-Type": "application/json",
    }


def account_token(account: dict) -> str:
    token = decrypt(account.get("access_token") or "")
    if not token:
        raise SocialPublishError("This channel has no valid token. Reconnect it in Social channels.")
    return token


# ── Facebook ─────────────────────────────────────────────────────────

async def publish_facebook(account: dict, text: str, link: Optional[str], image_url: Optional[str]) -> dict:
    token = account_token(account)
    page_id = account["remote_id"]
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        if link:
            # Link posts let Facebook build the preview card from the article's OG tags.
            resp = await client.post(f"{GRAPH}/{page_id}/feed", data={
                "message": text, "link": link, "access_token": token,
            })
        elif image_url:
            resp = await client.post(f"{GRAPH}/{page_id}/photos", data={
                "url": image_url, "caption": text, "access_token": token,
            })
        else:
            resp = await client.post(f"{GRAPH}/{page_id}/feed", data={
                "message": text, "access_token": token,
            })
        if resp.status_code >= 400:
            raise SocialPublishError(_graph_error(resp))
        data = resp.json()
        post_id = data.get("post_id") or data.get("id")
        return {"remote_id": post_id, "permalink": f"https://www.facebook.com/{post_id}" if post_id else None}


# ── Instagram ────────────────────────────────────────────────────────

async def publish_instagram(account: dict, text: str, image_url: Optional[str]) -> dict:
    if not image_url:
        raise SocialPublishError("Instagram needs an image. Add a featured image to the article first.")
    token = account_token(account)
    ig_id = account["remote_id"]
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post(f"{GRAPH}/{ig_id}/media", data={
            "image_url": image_url, "caption": text, "access_token": token,
        })
        if resp.status_code >= 400:
            raise SocialPublishError(_graph_error(resp))
        container = resp.json().get("id")

        # Instagram fetches the image asynchronously; wait until the container is ready.
        for _ in range(10):
            check = await client.get(f"{GRAPH}/{container}", params={
                "fields": "status_code", "access_token": token,
            })
            status = (check.json() or {}).get("status_code") if check.status_code < 400 else None
            if status == "FINISHED":
                break
            if status == "ERROR":
                raise SocialPublishError("Instagram could not process the image. Use a JPEG under 8 MB.")
            await asyncio.sleep(3)

        resp = await client.post(f"{GRAPH}/{ig_id}/media_publish", data={
            "creation_id": container, "access_token": token,
        })
        if resp.status_code >= 400:
            raise SocialPublishError(_graph_error(resp))
        media_id = resp.json().get("id")

        permalink = None
        info = await client.get(f"{GRAPH}/{media_id}", params={"fields": "permalink", "access_token": token})
        if info.status_code < 400:
            permalink = info.json().get("permalink")
        return {"remote_id": media_id, "permalink": permalink}


# ── LinkedIn ─────────────────────────────────────────────────────────

async def _linkedin_upload_image(client: httpx.AsyncClient, token: str, owner: str, image_url: str) -> Optional[str]:
    img = await client.get(image_url, follow_redirects=True)
    if img.status_code >= 400 or not img.content:
        return None
    init = await client.post(
        f"{LINKEDIN_API}/images?action=initializeUpload",
        headers=_li_headers(token),
        json={"initializeUploadRequest": {"owner": owner}},
    )
    if init.status_code >= 400:
        log.warning("LinkedIn image init failed: %s", init.text[:300])
        return None
    value = init.json().get("value") or {}
    upload_url, image_urn = value.get("uploadUrl"), value.get("image")
    if not upload_url or not image_urn:
        return None
    put = await client.put(upload_url, content=img.content, headers={"Authorization": f"Bearer {token}"})
    if put.status_code >= 400:
        log.warning("LinkedIn image upload failed: %s", put.text[:300])
        return None
    return image_urn


async def publish_linkedin(account: dict, text: str, link: Optional[str], image_url: Optional[str],
                           title: str = "", description: str = "") -> dict:
    token = account_token(account)
    author = f"urn:li:organization:{account['remote_id']}"
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        image_urn = await _linkedin_upload_image(client, token, author, image_url) if image_url else None

        body = {
            "author": author,
            "commentary": text,
            "visibility": "PUBLIC",
            "distribution": {"feedDistribution": "MAIN_FEED", "targetEntities": [], "thirdPartyDistributionChannels": []},
            "lifecycleState": "PUBLISHED",
            "isReshareDisabledByAuthor": False,
        }
        if link:
            article = {"source": link, "title": (title or link)[:200]}
            if description:
                article["description"] = description[:250]
            if image_urn:
                article["thumbnail"] = image_urn
            body["content"] = {"article": article}
        elif image_urn:
            body["content"] = {"media": {"id": image_urn, "altText": (title or "")[:120]}}

        resp = await client.post(f"{LINKEDIN_API}/posts", headers=_li_headers(token), json=body)
        if resp.status_code >= 400:
            try:
                msg = resp.json().get("message") or resp.text[:300]
            except Exception:
                msg = resp.text[:300]
            raise SocialPublishError(msg)
        urn = resp.headers.get("x-restli-id") or resp.headers.get("x-linkedin-id")
        permalink = f"https://www.linkedin.com/feed/update/{quote(urn, safe=':')}/" if urn else None
        return {"remote_id": urn, "permalink": permalink}


async def refresh_linkedin_token(account: dict, client_id: str, client_secret: str) -> bool:
    refresh = decrypt(account.get("refresh_token") or "")
    if not refresh:
        return False
    async with httpx.AsyncClient(timeout=TIMEOUT) as client:
        resp = await client.post("https://www.linkedin.com/oauth/v2/accessToken", data={
            "grant_type": "refresh_token",
            "refresh_token": refresh,
            "client_id": client_id,
            "client_secret": client_secret,
        })
    if resp.status_code >= 400:
        log.warning("LinkedIn refresh failed for %s: %s", account.get("id"), resp.text[:200])
        return False
    data = resp.json()
    now = datetime.now(timezone.utc)
    update = {
        "access_token": encrypt(data["access_token"]),
        "token_expires_at": (now + timedelta(seconds=int(data.get("expires_in", 0)))).isoformat(),
        "status": "connected",
        "updated_at": now.isoformat(),
    }
    if data.get("refresh_token"):
        update["refresh_token"] = encrypt(data["refresh_token"])
    await db.social_accounts.update_one({"id": account["id"]}, {"$set": update})
    return True


# ── Dispatch ─────────────────────────────────────────────────────────

async def publish_post(post: dict) -> dict:
    """Publish one row of db.social_posts and store the outcome on it."""
    account = await db.social_accounts.find_one({"id": post["account_id"]}, {"_id": 0})
    now = datetime.now(timezone.utc).isoformat()
    if not account:
        await db.social_posts.update_one({"id": post["id"]}, {"$set": {
            "status": "failed", "error": "The channel was removed.", "updated_at": now}})
        return {"ok": False, "error": "The channel was removed."}

    await db.social_posts.update_one({"id": post["id"]}, {"$set": {"status": "publishing", "updated_at": now}})
    link = post.get("link") if post.get("include_link") else None
    try:
        network = account["network"]
        if network == "facebook":
            result = await publish_facebook(account, post["text"], link, post.get("image_url"))
        elif network == "instagram":
            result = await publish_instagram(account, post["text"], post.get("image_url"))
        elif network == "linkedin":
            result = await publish_linkedin(account, post["text"], link, post.get("image_url"),
                                            post.get("title", ""), post.get("description", ""))
        else:
            raise SocialPublishError(f"Unknown network {network}")
    except SocialPublishError as e:
        msg = str(e)
    except httpx.HTTPError as e:
        msg = f"Network error: {e}"
    else:
        done = datetime.now(timezone.utc).isoformat()
        await db.social_posts.update_one({"id": post["id"]}, {"$set": {
            "status": "published", "error": None, "published_at": done, "updated_at": done,
            "remote_id": result.get("remote_id"), "permalink": result.get("permalink"),
        }})
        return {"ok": True, **result}

    await db.social_posts.update_one({"id": post["id"]}, {"$set": {
        "status": "failed", "error": msg, "updated_at": datetime.now(timezone.utc).isoformat()}})
    log.warning("Social post %s failed: %s", post["id"], msg)
    return {"ok": False, "error": msg}
