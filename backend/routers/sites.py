"""Sites/Landing Pages management routes."""
import uuid
import hashlib
from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Request

from database import db
from models.sites import (
    SiteCreate, SiteUpdate, SiteSubmissionCreate, SiteUserRole, SitePasswordCheck
)
from services.auth import get_current_user, require_admin
from services.s3_storage import upload_file_to_s3, is_s3_configured
from services.main_site_context import get_main_site_id_from_header

import logging
logger = logging.getLogger(__name__)

sites_router = APIRouter(prefix="/sites", tags=["sites"])

# Public form uploads: the extension comes from the checked content type,
# never from the name the visitor's browser sent.
IMAGE_EXTENSIONS = {
    "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp", "image/svg+xml": "svg",
}
UPLOAD_EXTENSIONS = {
    "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp",
    "audio/mpeg": "mp3", "audio/mp3": "mp3", "audio/wav": "wav", "audio/ogg": "ogg",
    "audio/aac": "aac", "audio/x-aac": "aac",
    "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "video/x-msvideo": "avi",
}


def _checked_extension(content_type: str, content: bytes) -> str:
    """The extension for an upload whose declared type is allowed and whose
    bytes look like that kind of file (image, audio or video)."""
    ext = UPLOAD_EXTENSIONS.get(content_type)
    if not ext:
        raise HTTPException(status_code=400, detail="Only images, audio and video files allowed")
    try:
        import magic
        sniffed = magic.from_buffer(content[:4096], mime=True) or ""
    except Exception:
        sniffed = ""
    kind = content_type.split("/")[0]
    if sniffed and not sniffed.startswith(kind + "/") and sniffed != "application/octet-stream":
        raise HTTPException(status_code=400, detail="The file does not match its type")
    return ext


def hash_password(password: str) -> str:
    """Hash a password for storage."""
    return hashlib.sha256(password.encode()).hexdigest()


def verify_password(password: str, hashed: str) -> bool:
    """Verify a password against its hash."""
    return hash_password(password) == hashed


async def _site_in_reach(site: dict, current_user: dict) -> bool:
    """A page belongs to one main site: only people who may open that main site reach it.

    The team is shared by every customer, so a team_id match alone is not enough.
    """
    if not site:
        return False
    main_site_id = site.get("main_site_id")
    if not main_site_id:
        return True
    from services.site_scope import can_open_site
    return await can_open_site(current_user, main_site_id)


# ============== SITE CRUD ==============

@sites_router.get("")
async def get_sites(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get all sites for the current main site context."""
    team_id = current_user.get('team_id')
    user_id = current_user.get('id')
    is_admin = current_user.get('role') == 'admin'
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build base query
    if main_site_id:
        # Multisite context - filter by main_site_id
        base_query = {"main_site_id": main_site_id}
    else:
        # Legacy context - filter by team_id
        base_query = {"team_id": team_id}
    
    if is_admin or current_user.get('is_network_admin'):
        # Admins see all sites in context
        sites = await db.sites.find(
            base_query,
            {"_id": 0, "password_hash": 0}
        ).to_list(100)
    else:
        # Non-admins see only sites they have access to
        user_site_access = await db.site_users.find(
            {"user_id": user_id},
            {"_id": 0, "site_id": 1}
        ).to_list(100)
        site_ids = [a["site_id"] for a in user_site_access]
        
        sites = await db.sites.find(
            {"id": {"$in": site_ids}, **base_query},
            {"_id": 0, "password_hash": 0}
        ).to_list(100)
    
    return [s for s in sites if await _site_in_reach(s, current_user)]


@sites_router.post("")
async def create_site(
    request: Request,
    site_data: SiteCreate,
    current_user: dict = Depends(require_admin)
):
    """Create a new site (mini site)."""
    team_id = current_user.get('team_id')
    
    # Get main_site_id from header first, then fallback to body
    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id and site_data.main_site_id:
        main_site_id = site_data.main_site_id
    
    # If main_site_id provided, validate it exists
    main_site = None
    if main_site_id:
        main_site = await db.main_sites.find_one({"id": main_site_id})
        if not main_site:
            raise HTTPException(status_code=404, detail="Main site not found")
        
        # Check if slug is unique within this main site
        existing = await db.sites.find_one({
            "main_site_id": main_site_id,
            "slug": site_data.slug.lower()
        })
        if existing:
            raise HTTPException(status_code=400, detail="This URL is already in use within this main site")
    else:
        # Check if slug is globally unique for sites without main_site
        existing = await db.sites.find_one({
            "slug": site_data.slug.lower(),
            "main_site_id": {"$exists": False}
        })
        if existing:
            raise HTTPException(status_code=400, detail="This URL is already in use")
    
    # Validate slug format
    if not site_data.slug.isalnum() and not all(c.isalnum() or c == '-' for c in site_data.slug):
        raise HTTPException(status_code=400, detail="URL may only contain letters, numbers, and hyphens")
    
    now = datetime.now(timezone.utc).isoformat()
    site_id = str(uuid.uuid4())
    
    site_doc = {
        "id": site_id,
        "team_id": team_id,
        "main_site_id": main_site_id,
        "name": site_data.name,
        "slug": site_data.slug.lower(),
        "logo_url": None,
        "logo_scale": 100,
        "header_image_url": None,
        "button_color": None,
        "background_color": None,
        "container_color": None,
        "audio_enabled": False,
        "audio_type": None,
        "audio_url": None,
        "audio_format": None,
        "video_enabled": False,
        "video_type": None,
        "video_url": None,
        "form_enabled": False,
        "form_file_upload_enabled": False,
        "form_fields": [
            {"id": "name", "label": "Name", "type": "text", "required": True},
            {"id": "phone", "label": "Phone", "type": "tel", "required": False},
            {"id": "message", "label": "Message", "type": "textarea", "required": False},
        ],
        "password_protected": False,
        "password_hash": None,
        "created_at": now,
        "updated_at": now
    }
    
    await db.sites.insert_one(site_doc)
    
    # Remove password_hash and _id from response
    del site_doc["password_hash"]
    site_doc.pop("_id", None)  # Remove MongoDB's _id field
    return site_doc


@sites_router.get("/{site_id}")
async def get_site(
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get a specific site."""
    team_id = current_user.get('team_id')
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query
    query = {"id": site_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    else:
        query["team_id"] = team_id
    
    site = await db.sites.find_one(
        query,
        {"_id": 0, "password_hash": 0}
    )
    
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    return site


@sites_router.put("/{site_id}")
async def update_site(
    site_id: str,
    site_data: SiteUpdate,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Update a site."""
    team_id = current_user.get('team_id')
    user_id = current_user.get('id')
    is_admin = current_user.get('role') == 'admin'
    is_network_admin = current_user.get('is_network_admin', False)
    main_site_id = request.headers.get('X-Main-Site-ID')
    
    # Check if user has editor access (skip for admins and network admins)
    if not is_admin and not is_network_admin:
        access = await db.site_users.find_one({
            "site_id": site_id,
            "user_id": user_id,
            "role": "editor"
        })
        if not access:
            raise HTTPException(status_code=403, detail="No edit permission")
    
    # First, find the site by ID
    site = await db.sites.find_one({"id": site_id})
    
    if not site:
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Verify authorization: user must have access to this site
    has_access = False
    
    # Check 1: main_site_id header matches site's main_site_id
    if main_site_id and site.get("main_site_id") == main_site_id:
        has_access = True
    
    # Check 2: user's team_id matches site's team_id
    if not has_access and team_id and site.get("team_id") == team_id:
        has_access = True
    
    # Check 3: network admin with access to the site's main_site
    if not has_access and is_network_admin and site.get("main_site_id"):
        # Check if network admin has access to this main site
        main_site_access = await db.main_site_users.find_one({
            "main_site_id": site.get("main_site_id"),
            "user_id": user_id
        })
        if main_site_access:
            has_access = True
    
    # Check 4: admin role with matching team
    if not has_access and is_admin and team_id and site.get("team_id") == team_id:
        has_access = True
    
    if not has_access or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    # If slug is being changed, check uniqueness
    if site_data.slug and site_data.slug != site.get("slug"):
        existing = await db.sites.find_one({"slug": site_data.slug, "id": {"$ne": site_id}})
        if existing:
            raise HTTPException(status_code=400, detail="This URL is already in use")
    
    update_data = site_data.model_dump(exclude_unset=True)
    
    # Hash password if provided
    if "password" in update_data:
        if update_data["password"]:
            update_data["password_hash"] = hash_password(update_data["password"])
        del update_data["password"]
    
    # Convert form_fields to dict format
    if "form_fields" in update_data and update_data["form_fields"]:
        update_data["form_fields"] = [
            f.model_dump() if hasattr(f, 'model_dump') else f 
            for f in update_data["form_fields"]
        ]
    
    update_data["updated_at"] = datetime.now(timezone.utc).isoformat()
    
    await db.sites.update_one(
        {"id": site_id},
        {"$set": update_data}
    )
    
    updated_site = await db.sites.find_one(
        {"id": site_id},
        {"_id": 0, "password_hash": 0}
    )
    
    return updated_site


@sites_router.delete("/{site_id}")
async def delete_site(
    site_id: str,
    current_user: dict = Depends(require_admin)
):
    """Delete a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id}, {"_id": 0, "id": 1, "main_site_id": 1})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    result = await db.sites.delete_one({"id": site_id, "team_id": team_id})
    
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Also delete related data
    await db.site_submissions.delete_many({"site_id": site_id})
    await db.site_users.delete_many({"site_id": site_id})
    
    return {"message": "Site deleted"}


# ============== SITE LOGO UPLOAD ==============

@sites_router.post("/{site_id}/logo")
async def upload_site_logo(
    site_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user)
):
    """Upload a logo for a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Validate file type
    allowed_types = ["image/png", "image/jpeg", "image/gif", "image/webp", "image/svg+xml"]
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Only images allowed")
    
    content = await file.read()
    ext = IMAGE_EXTENSIONS[file.content_type]
    
    # Clara Global Protect: scan before upload
    from services.global_protect import check_and_raise
    await check_and_raise(content, file.filename, file.content_type,
        user_id=current_user.get("id"), user_name=current_user.get("name"))
    
    if is_s3_configured():
        # Upload to S3
        file_key = f"sites/{site_id}/logo.{ext}"
        try:
            result = await upload_file_to_s3(content, file_key, file.content_type, main_site_id=site.get("main_site_id"))
            logo_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"S3 upload failed: {e}")
            raise HTTPException(status_code=500, detail="Upload failed")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    await db.sites.update_one(
        {"id": site_id},
        {"$set": {"logo_url": logo_url, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )
    
    return {"logo_url": logo_url}


# ============== SITE HEADER IMAGE UPLOAD ==============

@sites_router.post("/{site_id}/header")
async def upload_site_header(
    site_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user)
):
    """Upload a header image for a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Validate file type
    allowed_types = ["image/png", "image/jpeg", "image/gif", "image/webp"]
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Only images allowed")
    
    content = await file.read()
    ext = IMAGE_EXTENSIONS[file.content_type]
    
    # Clara Global Protect: scan before upload
    from services.global_protect import check_and_raise
    await check_and_raise(content, file.filename, file.content_type,
        user_id=current_user.get("id"), user_name=current_user.get("name"))
    
    if is_s3_configured():
        # Upload to S3
        file_key = f"sites/{site_id}/header.{ext}"
        try:
            result = await upload_file_to_s3(content, file_key, file.content_type, main_site_id=site.get("main_site_id"))
            header_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"S3 upload failed: {e}")
            raise HTTPException(status_code=500, detail="Upload failed")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    await db.sites.update_one(
        {"id": site_id},
        {"$set": {"header_image_url": header_url, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )
    
    return {"header_image_url": header_url}


# ============== SITE AUDIO UPLOAD ==============

@sites_router.post("/{site_id}/audio")
async def upload_site_audio(
    site_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(get_current_user)
):
    """Upload an audio file for a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Validate file type
    allowed_types = ["audio/mpeg", "audio/mp3", "audio/aac", "audio/x-aac"]
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Only MP3 or AAC files allowed")
    
    content = await file.read()
    ext = UPLOAD_EXTENSIONS[file.content_type]
    audio_format = "aac" if ext.lower() == "aac" else "mp3"
    
    # Clara Global Protect: scan before upload
    from services.global_protect import check_and_raise
    await check_and_raise(content, file.filename, file.content_type,
        user_id=current_user.get("id"), user_name=current_user.get("name"))
    
    if is_s3_configured():
        # Upload to S3
        file_key = f"sites/{site_id}/audio.{ext}"
        try:
            result = await upload_file_to_s3(content, file_key, file.content_type, main_site_id=site.get("main_site_id"))
            audio_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"S3 upload failed: {e}")
            raise HTTPException(status_code=500, detail="Upload failed")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    await db.sites.update_one(
        {"id": site_id},
        {"$set": {
            "audio_url": audio_url,
            "audio_type": "file",
            "audio_format": audio_format,
            "updated_at": datetime.now(timezone.utc).isoformat()
        }}
    )
    
    return {"audio_url": audio_url, "audio_format": audio_format}


# ============== SITE USER ACCESS ==============

@sites_router.get("/{site_id}/users")
async def get_site_users(
    site_id: str,
    current_user: dict = Depends(require_admin)
):
    """Get users with access to a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    site_users = await db.site_users.find(
        {"site_id": site_id},
        {"_id": 0}
    ).to_list(100)
    
    # Get user details
    user_ids = [su["user_id"] for su in site_users]
    users = await db.users.find(
        {"id": {"$in": user_ids}},
        {"_id": 0, "id": 1, "name": 1, "email": 1}
    ).to_list(100)
    
    user_map = {u["id"]: u for u in users}
    
    result = []
    for su in site_users:
        user_info = user_map.get(su["user_id"], {})
        result.append({
            "user_id": su["user_id"],
            "role": su["role"],
            "name": user_info.get("name", ""),
            "email": user_info.get("email", "")
        })
    
    return result


@sites_router.post("/{site_id}/users")
async def add_site_user(
    site_id: str,
    user_role: SiteUserRole,
    current_user: dict = Depends(require_admin)
):
    """Add a user to a site with a specific role."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Check if user exists in team
    user = await db.users.find_one({"id": user_role.user_id, "team_id": team_id})
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    
    # Upsert user access
    await db.site_users.update_one(
        {"site_id": site_id, "user_id": user_role.user_id},
        {"$set": {"role": user_role.role}},
        upsert=True
    )
    
    return {"message": "User added"}


@sites_router.delete("/{site_id}/users/{user_id}")
async def remove_site_user(
    site_id: str,
    user_id: str,
    current_user: dict = Depends(require_admin)
):
    """Remove a user from a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    await db.site_users.delete_one({"site_id": site_id, "user_id": user_id})
    
    return {"message": "User deleted"}


# ============== SITE SUBMISSIONS ==============

@sites_router.get("/{site_id}/submissions")
async def get_site_submissions(
    site_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Get form submissions for a site."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    submissions = await db.site_submissions.find(
        {"site_id": site_id},
        {"_id": 0}
    ).sort("created_at", -1).to_list(500)
    
    return submissions


@sites_router.delete("/{site_id}/submissions/{submission_id}")
async def delete_submission(
    site_id: str,
    submission_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Delete a submission."""
    team_id = current_user.get('team_id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    await db.site_submissions.delete_one({"id": submission_id, "site_id": site_id})
    
    return {"message": "Submission deleted"}


@sites_router.get("/{site_id}/submissions/count")
async def get_site_submission_count(
    site_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Get the count of unviewed submissions for a site."""
    team_id = current_user.get('team_id')
    user_id = current_user.get('id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    # Get last viewed timestamp for this user
    last_viewed = await db.site_submission_views.find_one({
        "site_id": site_id,
        "user_id": user_id
    })
    
    if last_viewed and last_viewed.get("viewed_at"):
        # Count submissions after last viewed
        count = await db.site_submissions.count_documents({
            "site_id": site_id,
            "created_at": {"$gt": last_viewed["viewed_at"]}
        })
    else:
        # Count all submissions
        count = await db.site_submissions.count_documents({"site_id": site_id})
    
    return {"count": count}


@sites_router.post("/{site_id}/submissions/mark-viewed")
async def mark_submissions_viewed(
    site_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Mark all submissions as viewed for the current user."""
    team_id = current_user.get('team_id')
    user_id = current_user.get('id')
    
    site = await db.sites.find_one({"id": site_id, "team_id": team_id})
    if not site or not await _site_in_reach(site, current_user):
        raise HTTPException(status_code=404, detail="Site not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    await db.site_submission_views.update_one(
        {"site_id": site_id, "user_id": user_id},
        {"$set": {"viewed_at": now}},
        upsert=True
    )
    
    return {"message": "Marked as viewed"}


# ============== PUBLIC ENDPOINTS ==============

@sites_router.get("/public/{slug}")
async def get_public_site(slug: str):
    """Get public site data by slug."""
    site = await db.sites.find_one(
        {"slug": slug.lower()},
        {"_id": 0, "password_hash": 0, "team_id": 0, "id": 0}
    )
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    return site


@sites_router.post("/public/{slug}/verify-password")
async def verify_site_password(slug: str, data: SitePasswordCheck):
    """Verify password for a protected site."""
    site = await db.sites.find_one({"slug": slug.lower()})
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    if not site.get("password_protected"):
        return {"valid": True}
    
    if verify_password(data.password, site.get("password_hash", "")):
        return {"valid": True}
    
    raise HTTPException(status_code=401, detail="Invalid password")


@sites_router.post("/public/{slug}/submit")
async def submit_site_form(slug: str, submission: SiteSubmissionCreate):
    """Submit a form on a public site."""
    site = await db.sites.find_one({"slug": slug.lower()})
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    if not site.get("form_enabled"):
        raise HTTPException(status_code=400, detail="Form is not active")
    
    now = datetime.now(timezone.utc).isoformat()
    submission_id = str(uuid.uuid4())
    
    submission_doc = {
        "id": submission_id,
        "site_id": site["id"],
        "name": submission.name,
        "phone": submission.phone,
        "message": submission.message,
        "custom_fields": submission.custom_fields or {},
        "file_urls": submission.file_urls or [],
        "created_at": now
    }
    
    await db.site_submissions.insert_one(submission_doc)
    
    return {"message": "Message sent", "id": submission_id}


@sites_router.post("/public/{slug}/upload-file")
async def upload_form_file(
    slug: str,
    file: UploadFile = File(...)
):
    """Upload a file for a form submission (images, audio, video)."""
    site = await db.sites.find_one({"slug": slug.lower()})
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    if not site.get("form_enabled"):
        raise HTTPException(status_code=400, detail="Form is not active")
    
    if not site.get("form_file_upload_enabled"):
        raise HTTPException(status_code=400, detail="File uploads are not allowed")
    
    # Validate file type - allow images, audio, video
    allowed_types = [
        # Images
        "image/png", "image/jpeg", "image/gif", "image/webp",
        # Audio
        "audio/mpeg", "audio/mp3", "audio/wav", "audio/ogg", "audio/aac", "audio/x-aac",
        # Video
        "video/mp4", "video/webm", "video/quicktime", "video/x-msvideo"
    ]
    
    if file.content_type not in allowed_types:
        raise HTTPException(
            status_code=400, 
            detail="Only images, audio and video files allowed"
        )
    
    # Check file size (max 50MB)
    content = await file.read()
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File is too large (max 50MB)")
    
    ext = _checked_extension(file.content_type, content)
    file_id = str(uuid.uuid4())
    
    if is_s3_configured():
        # Upload to S3
        file_key = f"sites/{site['id']}/submissions/{file_id}.{ext}"
        try:
            result = await upload_file_to_s3(content, file_key, file.content_type, main_site_id=site.get("main_site_id"))
            file_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"S3 upload failed: {e}")
            raise HTTPException(status_code=500, detail="Upload failed")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    return {
        "file_url": file_url,
        "filename": file.filename,
        "content_type": file.content_type
    }



# ============== MULTISITE PUBLIC ENDPOINTS ==============

@sites_router.get("/public/{main_site_slug}/{site_slug}")
async def get_public_site_multisite(main_site_slug: str, site_slug: str):
    """Get public site data by main site slug and site slug."""
    # Find main site
    main_site = await db.main_sites.find_one(
        {"slug": main_site_slug.lower()},
        {"_id": 0, "id": 1}
    )
    
    if not main_site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    # Find site within main site
    site = await db.sites.find_one(
        {"main_site_id": main_site["id"], "slug": site_slug.lower()},
        {"_id": 0, "password_hash": 0, "team_id": 0}
    )
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    return site


@sites_router.post("/public/{main_site_slug}/{site_slug}/verify-password")
async def verify_site_password_multisite(main_site_slug: str, site_slug: str, data: SitePasswordCheck):
    """Verify password for a protected site (multisite)."""
    main_site = await db.main_sites.find_one({"slug": main_site_slug.lower()})
    if not main_site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    site = await db.sites.find_one({
        "main_site_id": main_site["id"],
        "slug": site_slug.lower()
    })
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    if not site.get("password_protected"):
        return {"valid": True}
    
    if verify_password(data.password, site.get("password_hash", "")):
        return {"valid": True}
    
    raise HTTPException(status_code=401, detail="Invalid password")


@sites_router.post("/public/{main_site_slug}/{site_slug}/submit")
async def submit_site_form_multisite(main_site_slug: str, site_slug: str, submission: SiteSubmissionCreate):
    """Submit a form on a public site (multisite)."""
    main_site = await db.main_sites.find_one({"slug": main_site_slug.lower()})
    if not main_site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    site = await db.sites.find_one({
        "main_site_id": main_site["id"],
        "slug": site_slug.lower()
    })
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    if not site.get("form_enabled"):
        raise HTTPException(status_code=400, detail="Form is not active")
    
    now = datetime.now(timezone.utc).isoformat()
    submission_id = str(uuid.uuid4())
    
    submission_doc = {
        "id": submission_id,
        "site_id": site["id"],
        "name": submission.name,
        "phone": submission.phone,
        "message": submission.message,
        "custom_fields": submission.custom_fields or {},
        "file_urls": submission.file_urls or [],
        "created_at": now
    }
    
    await db.site_submissions.insert_one(submission_doc)
    
    return {"message": "Message sent", "id": submission_id}


@sites_router.post("/public/{main_site_slug}/{site_slug}/upload-file")
async def upload_form_file_multisite(
    main_site_slug: str,
    site_slug: str,
    file: UploadFile = File(...)
):
    """Upload a file for a form submission (multisite)."""
    main_site = await db.main_sites.find_one({"slug": main_site_slug.lower()})
    if not main_site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    site = await db.sites.find_one({
        "main_site_id": main_site["id"],
        "slug": site_slug.lower()
    })
    
    if not site:
        raise HTTPException(status_code=404, detail="Page not found")
    
    if not site.get("form_enabled"):
        raise HTTPException(status_code=400, detail="Form is not active")
    
    if not site.get("form_file_upload_enabled"):
        raise HTTPException(status_code=400, detail="File uploads are not allowed")
    
    # Validate file type
    allowed_types = [
        "image/png", "image/jpeg", "image/gif", "image/webp",
        "audio/mpeg", "audio/mp3", "audio/wav", "audio/ogg", "audio/aac", "audio/x-aac",
        "video/mp4", "video/webm", "video/quicktime", "video/x-msvideo"
    ]
    
    if file.content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Only images, audio and video files allowed")
    
    content = await file.read()
    if len(content) > 50 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="File too large (max 50MB)")
    
    ext = _checked_extension(file.content_type, content)
    file_id = str(uuid.uuid4())
    
    if is_s3_configured():
        file_key = f"sites/{site['id']}/submissions/{file_id}.{ext}"
        try:
            result = await upload_file_to_s3(content, file_key, file.content_type, main_site_id=site.get("main_site_id"))
            file_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            logger.error(f"S3 upload failed: {e}")
            raise HTTPException(status_code=500, detail="Upload failed")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    return {
        "file_url": file_url,
        "filename": file.filename,
        "content_type": file.content_type
    }
