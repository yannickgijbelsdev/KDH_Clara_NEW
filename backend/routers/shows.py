"""Show and rundown management routes."""
from fastapi import APIRouter, HTTPException, Depends, status, Query, UploadFile, File, Request, BackgroundTasks
from fastapi.responses import HTMLResponse
from typing import Optional, List
from pydantic import BaseModel
from datetime import datetime, timezone, timedelta
from pathlib import Path
import uuid
import re
import mimetypes
import logging

from database import db, UPLOADS_DIR
from models.shows import (
    ShowCreate, ShowUpdate, ShowResponse,
    RundownItemCreate, RundownItemUpdate, RundownItemResponse,
    ReorderRequest, AttachContentRequest, ShowTitleCreate, ShowTitleUpdate, ShowTitleResponse,
    StudioCreate, StudioUpdate, StudioResponse
)
from models.content import ContentItemResponse
from models.media import AttachMediaRequest, RundownItemMediaResponse
from services.auth import get_current_user, require_editor_or_admin, require_admin
from services.websocket import ws_manager
from services.helpers import get_content_with_publish_statuses
from services.s3_storage import upload_file_to_s3, delete_file_from_s3, is_s3_configured
from services.main_site_context import get_main_site_id_from_header
from services.timezone_utils import today_brussels, format_datetime_brussels
from services.audit import log_action, get_client_ip

logger = logging.getLogger(__name__)

shows_router = APIRouter(prefix="/shows", tags=["Shows"])


async def _trigger_radioplayer_schedule_push():
    """Background task to push schedule to Radioplayer after show changes."""
    try:
        from services.radioplayer import auto_push_schedule_for_grk
        await auto_push_schedule_for_grk()
    except Exception as e:
        logger.error(f"Radioplayer schedule push error: {e}")

# Create show images directory (fallback for local storage)
SHOW_IMAGES_DIR = UPLOADS_DIR.parent / 'show_images'
SHOW_IMAGES_DIR.mkdir(parents=True, exist_ok=True)

# Create show title images directory (fallback for local storage)
SHOW_TITLE_IMAGES_DIR = UPLOADS_DIR.parent / 'show_title_images'
SHOW_TITLE_IMAGES_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_IMAGE_TYPES = {'image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif'}
MAX_IMAGE_SIZE = 10 * 1024 * 1024  # 10MB


def generate_occurrence_dates(start_date: str, interval_weeks: int, end_date: Optional[str], max_occurrences: int = 52) -> List[str]:
    """Generate dates for recurring shows."""
    dates = []
    current = datetime.strptime(start_date, '%Y-%m-%d')
    
    if end_date:
        end = datetime.strptime(end_date, '%Y-%m-%d')
    else:
        # Default to 1 year ahead if no end date
        end = current + timedelta(days=365)
    
    while current <= end and len(dates) < max_occurrences:
        dates.append(current.strftime('%Y-%m-%d'))
        current += timedelta(weeks=interval_weeks)
    
    return dates


# ============== SHOW TITLES (Templates) ==============

async def _enrich_show_video_endpoint(show: dict) -> dict:
    """Denormalise ``video_endpoint_id`` into ``video_endpoint_name`` so
    consumers (Clara UI, RDS scheduler snapshot, third-party feeds) don't
    need a second query to render the pill label.

    Mutates ``show`` in place and returns it. Safe to call with None or
    an empty dict.
    """
    if not show:
        return show
    vid = show.get("video_endpoint_id")
    if not vid:
        show["video_endpoint_name"] = None
        return show
    ep = await db.video_endpoints.find_one(
        {"id": vid}, {"_id": 0, "name": 1}
    )
    show["video_endpoint_name"] = (ep or {}).get("name")
    return show


async def get_presenters_info(presenter_ids: List[str], main_site_id: str = None, team_id: str = None) -> List[dict]:
    """Fetch presenter information for given IDs.
    
    In multisite context, gets users with access to the main site.
    Falls back to team_id for legacy support.
    """
    if not presenter_ids:
        return []
    
    if main_site_id:
        # Get users from the presenter_ids list who have access to this main site
        # First, get the user_ids that have access
        user_accesses = await db.main_site_users.find(
            {"main_site_id": main_site_id, "user_id": {"$in": presenter_ids}},
            {"_id": 0, "user_id": 1}
        ).to_list(100)
        valid_user_ids = [ua["user_id"] for ua in user_accesses]
        
        # Then get user details
        presenters = await db.users.find(
            {"id": {"$in": valid_user_ids}},
            {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1}
        ).to_list(100)
    elif team_id:
        presenters = await db.users.find(
            {"id": {"$in": presenter_ids}, "team_id": team_id},
            {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1}
        ).to_list(100)
    else:
        # Just get the users without team filter
        presenters = await db.users.find(
            {"id": {"$in": presenter_ids}},
            {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1}
        ).to_list(100)

    # Normalise each presenter to always carry a resolvable `avatar_url` string
    # so clients (ShowManagement, calendars, public schedule) can render the
    # overlapping composite directly without re-querying the user record.
    for p in presenters:
        if not p.get("avatar_url"):
            av = p.get("avatar")
            if isinstance(av, dict):
                p["avatar_url"] = av.get("s3_url") or (
                    f"/uploads/avatars/{av['file_key']}" if av.get("file_key") else ""
                )

    # Preserve order from presenter_ids
    presenter_map = {p["id"]: p for p in presenters}
    return [presenter_map[pid] for pid in presenter_ids if pid in presenter_map]


@shows_router.get("/titles", response_model=List[ShowTitleResponse])
async def get_show_titles(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get all show titles for the main site or team. Available to all users."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')
    
    if main_site_id:
        query = {"main_site_id": main_site_id}
    else:
        query = {"team_id": team_id}
    
    titles = await db.show_titles.find(query, {"_id": 0}).sort("name", 1).to_list(100)
    
    # Enrich with presenter info
    for title in titles:
        presenter_ids = title.get("default_presenter_ids", [])
        if presenter_ids:
            title["default_presenters"] = await get_presenters_info(presenter_ids, main_site_id, team_id)
    
    return titles


@shows_router.post("/titles", response_model=ShowTitleResponse, status_code=status.HTTP_201_CREATED)
async def create_show_title(
    request: Request,
    title_data: ShowTitleCreate,
    current_user: dict = Depends(require_admin)
):
    """Create a new show title. Admin only."""
    title_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')
    
    # Duplicate name check REMOVED — teams asked to be able to run two shows
    # with the same title in parallel (e.g. re-run seasons, replay slots).
    # Downstream lookups (RDS resolver, calendar, public API) will pick the
    # newest matching title so behaviour stays deterministic; we keep the
    # uniqueness relaxed instead of hard-blocking creation.
    
    title_doc = {
        "id": title_id,
        "name": title_data.name,
        "description": title_data.description or "",
        "default_start_time": title_data.default_start_time,
        "default_end_time": title_data.default_end_time,
        "rds_station": title_data.rds_station or "none",
        "default_presenter_ids": title_data.default_presenter_ids or [],
        "team_id": team_id,
        "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
        "created_by": current_user['id'],
        "created_at": now
    }
    
    await db.show_titles.insert_one(title_doc)
    title_doc.pop('_id', None)
    
    # Add presenter info to response
    if title_doc.get("default_presenter_ids"):
        title_doc["default_presenters"] = await get_presenters_info(title_doc["default_presenter_ids"], main_site_id, team_id)
    
    return title_doc


@shows_router.put("/titles/{title_id}", response_model=ShowTitleResponse)
async def update_show_title(
    title_id: str,
    title_data: ShowTitleUpdate,
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Update a show title. Admin only.
    
    When the name is changed, all shows with the old name will be updated to the new name.
    """
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')
    
    # Build query based on context
    if main_site_id:
        query = {"id": title_id, "main_site_id": main_site_id}
    else:
        query = {"id": title_id, "team_id": team_id}
    
    title = await db.show_titles.find_one(query)
    if not title:
        raise HTTPException(status_code=404, detail="Show title not found")
    
    old_name = title.get("name")
    update_dict = {k: v for k, v in title_data.model_dump().items() if v is not None}
    
    if "name" in update_dict:
        new_name = update_dict["name"]
        # Only run the duplicate check when the name is actually changing —
        # saving the title with the same name (e.g. only presenters or RDS
        # station were edited) must not be blocked.
        name_changed = (old_name or "").strip().lower() != (new_name or "").strip().lower()
        if name_changed:
            # Check for duplicates (case-insensitive, exact match, excluding self).
            # Escape regex metacharacters so titles like "Rock'n'Roll (90s)" work.
            safe_name = re.escape(new_name)
            if main_site_id:
                dup_query = {"main_site_id": main_site_id, "name": {"$regex": f"^{safe_name}$", "$options": "i"}, "id": {"$ne": title_id}}
            else:
                dup_query = {"team_id": team_id, "name": {"$regex": f"^{safe_name}$", "$options": "i"}, "id": {"$ne": title_id}}

            existing = await db.show_titles.find_one(dup_query)
            if existing:
                raise HTTPException(status_code=400, detail="A show title with this name already exists")

        # Update all shows with the old name to use the new name
        if old_name and new_name and old_name != new_name:
            if main_site_id:
                show_query = {"title": old_name, "main_site_id": main_site_id}
            else:
                show_query = {"title": old_name, "team_id": team_id}
            
            result = await db.shows.update_many(show_query, {"$set": {"title": new_name}})
            logger.info(f"Updated {result.modified_count} shows from '{old_name}' to '{new_name}'")
            
            # Also update any cached rundowns with the old show title
            await db.rds_cached_rundowns.update_many(
                {"show_title": old_name},
                {"$set": {"show_title": new_name}}
            )
    
    # Handle default_presenter_ids - allow setting to empty list
    if title_data.default_presenter_ids is not None:
        update_dict["default_presenter_ids"] = title_data.default_presenter_ids
        
        # Also update all shows with this title to sync presenters
        old_title = await db.show_titles.find_one({"id": title_id}, {"name": 1})
        if old_title:
            if main_site_id:
                show_query = {"title": old_title["name"], "main_site_id": main_site_id}
            else:
                show_query = {"title": old_title["name"], "team_id": team_id}
            await db.shows.update_many(show_query, {"$set": {"presenter_ids": title_data.default_presenter_ids}})
            logger.info(f"Synced presenter_ids to all shows with title '{old_title['name']}'")
    
    if update_dict:
        await db.show_titles.update_one(
            {"id": title_id},
            {"$set": update_dict}
        )
    
    updated = await db.show_titles.find_one({"id": title_id}, {"_id": 0})
    
    # Add presenter info to response
    if updated.get("default_presenter_ids"):
        updated["default_presenters"] = await get_presenters_info(updated["default_presenter_ids"], main_site_id, team_id)
    
    return updated


@shows_router.delete("/titles/{title_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_show_title(
    title_id: str,
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Delete a show title. Admin only. Multisite-aware: prefers the
    X-Main-Site-ID header (the only field consistently populated for newer
    show titles); falls back to team_id for legacy records."""
    main_site_id = await get_main_site_id_from_header(request)
    if main_site_id:
        query = {"id": title_id, "main_site_id": main_site_id}
    else:
        query = {"id": title_id, "team_id": current_user.get('team_id')}
    result = await db.show_titles.delete_one(query)
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Show title not found")


@shows_router.post("/titles/{title_id}/image")
async def upload_show_title_image(
    title_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(require_admin)
):
    """Upload an image for a show title to S3. Admin only."""
    # Verify title exists
    title = await db.show_titles.find_one({
        "id": title_id,
        "team_id": current_user.get('team_id')
    })
    if not title:
        raise HTTPException(status_code=404, detail="Show title not found")
    
    # Validate file type
    content_type = file.content_type or mimetypes.guess_type(file.filename)[0]
    if content_type not in ALLOWED_IMAGE_TYPES:
        raise HTTPException(status_code=400, detail="Invalid image type. Allowed: JPEG, PNG, GIF, WebP, HEIC")
    
    # Read file content
    content = await file.read()
    
    # Clara Global Protect: scan before upload
    from services.global_protect import check_and_raise
    await check_and_raise(content, file.filename, content_type,
        user_id=current_user.get("id"), user_name=current_user.get("name"))
    
    if len(content) > MAX_IMAGE_SIZE:
        raise HTTPException(status_code=400, detail="File too large. Max 10MB")
    
    # Delete old image if exists
    if title.get('image'):
        old_key = title['image'].get('file_key', '')
        if old_key.startswith("show_titles/") and is_s3_configured():
            try:
                await delete_file_from_s3(old_key)
            except Exception:
                pass
        else:
            old_path = SHOW_TITLE_IMAGES_DIR / old_key
            if old_path.exists():
                old_path.unlink()
    
    # Generate storage key and upload
    file_ext = Path(file.filename).suffix or '.jpg'
    scope_segment = current_user.get('team_id') or current_user.get('main_site_id') or 'shared'
    storage_key = f"show_titles/{scope_segment}/{title_id}_{uuid.uuid4().hex[:8]}{file_ext}"
    s3_url = None
    
    if is_s3_configured():
        try:
            result = await upload_file_to_s3(content, storage_key, content_type, main_site_id=title.get("main_site_id"))
            s3_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to upload: {str(e)}")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    # Update title record
    image_data = {
        "file_key": storage_key,
        "s3_url": s3_url,
        "filename": file.filename,
        "mime_type": content_type,
        "size": len(content)
    }
    
    await db.show_titles.update_one(
        {"id": title_id},
        {"$set": {"image": image_data}}
    )
    
    # Sync image to all shows with this title name
    title_name = title.get("name")
    if title_name:
        result = await db.shows.update_many(
            {"title": title_name, "team_id": current_user.get('team_id')},
            {"$set": {"image": image_data}}
        )
        logger.info(f"Synced image to {result.modified_count} shows for '{title_name}'")
        
        # Also update RDS cached rundowns
        await db.rds_cached_rundowns.update_many(
            {"show_title": title_name},
            {"$set": {"show_image": image_data}}
        )
    
    return {"image": image_data}


@shows_router.delete("/titles/{title_id}/image")
async def delete_show_title_image(
    title_id: str,
    current_user: dict = Depends(require_admin)
):
    """Remove image from a show title. Admin only.
    
    Also removes the image from all shows with this title.
    """
    title = await db.show_titles.find_one({
        "id": title_id,
        "team_id": current_user.get('team_id')
    })
    if not title:
        raise HTTPException(status_code=404, detail="Show title not found")
    
    if title.get('image'):
        storage_key = title['image'].get('file_key', '')
        if storage_key.startswith("show_titles/") and is_s3_configured():
            try:
                await delete_file_from_s3(storage_key)
            except Exception:
                pass
        else:
            file_path = SHOW_TITLE_IMAGES_DIR / storage_key
            if file_path.exists():
                file_path.unlink()
    
    await db.show_titles.update_one(
        {"id": title_id},
        {"$unset": {"image": ""}}
    )
    
    # Also remove image from all shows with this title
    title_name = title.get("name")
    if title_name:
        result = await db.shows.update_many(
            {"title": title_name, "team_id": current_user.get('team_id')},
            {"$unset": {"image": ""}}
        )
        logger.info(f"Removed image from {result.modified_count} shows for '{title_name}'")
        
        # Also update RDS cached rundowns
        await db.rds_cached_rundowns.update_many(
            {"show_title": title_name},
            {"$unset": {"show_image": ""}}
        )
    
    return {"message": "Image removed"}


@shows_router.post("/titles/sync-images")
async def sync_show_title_images(
    current_user: dict = Depends(require_admin)
):
    """Sync images from show titles to all shows with matching titles.
    
    This fixes shows that were created before their show title had an image,
    or recurring shows that didn't get the image propagated.
    """
    team_id = current_user.get('team_id')
    
    # Get all show titles with images
    titles_with_images = await db.show_titles.find(
        {"team_id": team_id, "image": {"$exists": True, "$ne": None}},
        {"_id": 0, "name": 1, "image": 1}
    ).to_list(100)
    
    total_updated = 0
    updated_titles = []
    
    for title in titles_with_images:
        title_name = title.get("name")
        title_image = title.get("image")
        
        if not title_name or not title_image:
            continue
        
        # Update all shows with this title that don't have an image
        result = await db.shows.update_many(
            {
                "title": title_name,
                "team_id": team_id,
                "$or": [
                    {"image": {"$exists": False}},
                    {"image": None}
                ]
            },
            {"$set": {"image": title_image}}
        )
        
        if result.modified_count > 0:
            total_updated += result.modified_count
            updated_titles.append({
                "title": title_name,
                "shows_updated": result.modified_count
            })
            logger.info(f"Synced image to {result.modified_count} shows for '{title_name}'")
    
    return {
        "success": True,
        "total_shows_updated": total_updated,
        "details": updated_titles
    }


# ============== STUDIOS/ROOMS ==============

@shows_router.get("/studios", response_model=List[StudioResponse])
async def get_studios(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get all studios for the main site or team. Available to all users."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"main_site_id": main_site_id}
    else:
        query = {"team_id": current_user.get('team_id')}
    
    studios = await db.studios.find(query, {"_id": 0}).sort("name", 1).to_list(100)
    return studios



@shows_router.get("/team-members")
async def get_show_team_members(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get team members for presenter selection in show management.
    This endpoint is under /api/shows so it uses show_management permissions
    instead of team_settings, allowing non-admin users with show_management access."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        user_accesses = await db.main_site_users.find(
            {"main_site_id": main_site_id},
            {"_id": 0, "user_id": 1}
        ).to_list(100)
        user_ids = [ua["user_id"] for ua in user_accesses]
        
        if user_ids:
            users = await db.users.find(
                {"id": {"$in": user_ids}, "is_system_account": {"$ne": True}},
                {"_id": 0, "id": 1, "name": 1, "email": 1, "role": 1, "avatar": 1}
            ).to_list(100)
            return users
    
    return []



@shows_router.post("/studios", response_model=StudioResponse, status_code=status.HTTP_201_CREATED)
async def create_studio(
    request: Request,
    studio_data: StudioCreate,
    current_user: dict = Depends(require_admin)
):
    """Create a new studio. Admin only."""
    studio_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Check for duplicate name within the same context
    if main_site_id:
        dup_query = {"main_site_id": main_site_id, "name": {"$regex": f"^{studio_data.name}$", "$options": "i"}}
    else:
        dup_query = {"team_id": current_user.get('team_id'), "name": {"$regex": f"^{studio_data.name}$", "$options": "i"}}
    
    existing = await db.studios.find_one(dup_query)
    if existing:
        raise HTTPException(status_code=400, detail="A studio with this name already exists")
    
    studio_doc = {
        "id": studio_id,
        "name": studio_data.name,
        "description": studio_data.description or "",
        "team_id": current_user.get('team_id'),
        "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
        "created_by": current_user['id'],
        "created_at": now
    }
    
    await db.studios.insert_one(studio_doc)
    studio_doc.pop('_id', None)
    return studio_doc


@shows_router.put("/studios/{studio_id}", response_model=StudioResponse)
async def update_studio(
    studio_id: str,
    studio_data: StudioUpdate,
    current_user: dict = Depends(require_admin)
):
    """Update a studio. Admin only."""
    studio = await db.studios.find_one({
        "id": studio_id,
        "team_id": current_user.get('team_id')
    })
    if not studio:
        raise HTTPException(status_code=404, detail="Studio not found")
    
    update_dict = {k: v for k, v in studio_data.model_dump().items() if v is not None}
    
    if "name" in update_dict:
        existing = await db.studios.find_one({
            "team_id": current_user.get('team_id'),
            "name": {"$regex": f"^{update_dict['name']}$", "$options": "i"},
            "id": {"$ne": studio_id}
        })
        if existing:
            raise HTTPException(status_code=400, detail="A studio with this name already exists")
    
    if update_dict:
        await db.studios.update_one(
            {"id": studio_id},
            {"$set": update_dict}
        )
    
    updated = await db.studios.find_one({"id": studio_id}, {"_id": 0})
    return updated


@shows_router.delete("/studios/{studio_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_studio(
    studio_id: str,
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Delete a studio. Admin only. Multisite-aware."""
    main_site_id = await get_main_site_id_from_header(request)
    if main_site_id:
        query = {"id": studio_id, "main_site_id": main_site_id}
    else:
        query = {"id": studio_id, "team_id": current_user.get('team_id')}
    result = await db.studios.delete_one(query)
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Studio not found")


# ============== SHOW IMAGE UPLOAD ==============

@shows_router.post("/{show_id}/image")
async def upload_show_image(
    show_id: str,
    file: UploadFile = File(...),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Upload an image for a show to S3."""
    show = await db.shows.find_one({
        "id": show_id,
        "team_id": current_user.get('team_id')
    })
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    allowed_types = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif']
    content_type = file.content_type or mimetypes.guess_type(file.filename)[0]
    if content_type not in allowed_types:
        raise HTTPException(status_code=400, detail="Invalid file type. Allowed: JPEG, PNG, GIF, WebP, HEIC")
    
    # Delete old image if exists
    old_image = show.get("image")
    if old_image:
        old_key = old_image.get("file_storage_key", "")
        if old_key.startswith("shows/") and is_s3_configured():
            try:
                await delete_file_from_s3(old_key)
            except Exception:
                pass
        else:
            old_file = SHOW_IMAGES_DIR / old_key
            if old_file.exists():
                old_file.unlink()
    
    # Read file content
    file_content = await file.read()
    file_size = len(file_content)
    
    # Save to S3 or local
    file_ext = Path(file.filename).suffix or '.jpg'
    scope_segment = current_user.get('team_id') or current_user.get('main_site_id') or 'shared'
    storage_key = f"shows/{scope_segment}/{show_id}_{uuid.uuid4().hex[:8]}{file_ext}"
    s3_url = None
    
    if is_s3_configured():
        try:
            result = await upload_file_to_s3(file_content, storage_key, content_type, main_site_id=show.get("main_site_id"))
            s3_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to upload: {str(e)}")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    now = datetime.now(timezone.utc).isoformat()
    image_data = {
        "file_storage_key": storage_key,
        "s3_url": s3_url,
        "file_name": file.filename,
        "mime_type": content_type,
        "size": file_size
    }
    
    await db.shows.update_one(
        {"id": show_id},
        {"$set": {"image": image_data, "updated_at": now}}
    )
    
    return {"success": True, "image": image_data}


@shows_router.delete("/{show_id}/image")
async def delete_show_image(
    show_id: str,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Delete the image from a show."""
    show = await db.shows.find_one({
        "id": show_id,
        "team_id": current_user.get('team_id')
    })
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    image = show.get("image")
    if image:
        storage_key = image.get("file_storage_key", "")
        if storage_key.startswith("shows/") and is_s3_configured():
            try:
                await delete_file_from_s3(storage_key)
            except Exception:
                pass
        else:
            file_path = SHOW_IMAGES_DIR / storage_key
            if file_path.exists():
                file_path.unlink()
    
    await db.shows.update_one(
        {"id": show_id},
        {"$set": {"image": None, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )
    
    return {"success": True}


# ============== SHOWS CRUD ==============

@shows_router.get("", response_model=List[ShowResponse])
async def get_shows(
    request: Request,
    status: Optional[str] = None,
    date_from: Optional[str] = None,
    date_to: Optional[str] = None,
    current_user: dict = Depends(get_current_user)
):
    """Get shows for the current main site or team."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"main_site_id": main_site_id}
    else:
        # Fallback to team_id for backwards compatibility
        query = {"team_id": current_user.get('team_id')}
    
    if status:
        query["status"] = status
    if date_from or date_to:
        query["date"] = {}
        if date_from:
            query["date"]["$gte"] = date_from
        if date_to:
            query["date"]["$lte"] = date_to
        if not query["date"]:
            del query["date"]
    
    # Increase limit to handle large recurring show sets
    # Sort ascending by date to ensure oldest shows aren't cut off
    shows = await db.shows.find(query, {"_id": 0}).sort("date", 1).to_list(5000)
    
    # Get studio names for shows that have studio_id
    studio_ids = list(set(s.get('studio_id') for s in shows if s.get('studio_id')))
    studios_map = {}
    if studio_ids:
        studios = await db.studios.find({"id": {"$in": studio_ids}}, {"_id": 0}).to_list(100)
        studios_map = {s['id']: s['name'] for s in studios}
    
    # Get all presenter IDs and fetch info
    all_presenter_ids = []
    for show in shows:
        all_presenter_ids.extend(show.get('presenter_ids', []))
    all_presenter_ids = list(set(all_presenter_ids))
    
    presenters_map = {}
    if all_presenter_ids:
        presenters = await db.users.find(
            {"id": {"$in": all_presenter_ids}},
            {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1}
        ).to_list(100)
        # Normalise avatar → avatar_url so the frontend composite can render
        # overlapping circles without an extra lookup per presenter.
        for p in presenters:
            if not p.get("avatar_url"):
                av = p.get("avatar")
                if isinstance(av, dict):
                    p["avatar_url"] = av.get("s3_url") or (
                        f"/uploads/avatars/{av['file_key']}" if av.get("file_key") else ""
                    )
        presenters_map = {p["id"]: p for p in presenters}
    
    # Get station assignments from show_titles
    title_names = list(set(s.get('title') for s in shows if s.get('title')))
    station_map = {}
    if title_names:
        title_docs = await db.show_titles.find(
            {"name": {"$in": title_names}, "main_site_id": main_site_id} if main_site_id else {"name": {"$in": title_names}},
            {"_id": 0, "name": 1, "rds_station": 1}
        ).to_list(200)
        station_map = {t['name']: t.get('rds_station', 'none') for t in title_docs}

    # Bulk-enrich `video_endpoint_name` in one query so the list rendering
    # can show endpoint labels without an extra roundtrip per row.
    endpoint_ids = list({s.get("video_endpoint_id") for s in shows if s.get("video_endpoint_id")})
    ep_map: dict = {}
    if endpoint_ids:
        cursor = db.video_endpoints.find(
            {"id": {"$in": endpoint_ids}}, {"_id": 0, "id": 1, "name": 1}
        )
        async for e in cursor:
            ep_map[e["id"]] = e.get("name")

    for show in shows:
        if show.get('studio_id'):
            show['studio_name'] = studios_map.get(show['studio_id'])
        # Add presenter info
        presenter_ids = show.get('presenter_ids', [])
        if presenter_ids:
            show['presenters'] = [presenters_map[pid] for pid in presenter_ids if pid in presenters_map]
        # Add station label
        show['rds_station'] = station_map.get(show.get('title'), 'none')
        # Add video endpoint name (denormalised)
        vid = show.get("video_endpoint_id")
        show["video_endpoint_name"] = ep_map.get(vid) if vid else None
    
    return shows


@shows_router.post("", response_model=ShowResponse, status_code=status.HTTP_201_CREATED)
async def create_show(
    request: Request,
    show_data: ShowCreate,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Create a new show. If recurring, also creates future occurrences."""
    now = datetime.now(timezone.utc).isoformat()
    team_id = current_user.get('team_id', '')
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)

    # ── Room conflict check ── If a studio is picked and the show blocks the
    # room, verify the slot is free against other blocking shows/bookings
    # BEFORE we start inserting occurrences.
    if show_data.studio_id and (show_data.blocks_room is not False):
        from routers.bookings import find_room_conflict, _combine_show_datetime
        s_start = _combine_show_datetime(show_data.date, show_data.start_time)
        s_end = _combine_show_datetime(show_data.date, show_data.end_time)
        if s_start and s_end and s_start < s_end:
            conflict = await find_room_conflict(
                show_data.studio_id, s_start.isoformat(), s_end.isoformat(),
                blocks_room=True,
                main_site_id=main_site_id, team_id=team_id,
            )
            if conflict:
                raise HTTPException(status_code=409, detail={
                    "message": f"Room is already booked ({conflict['type']}): {conflict.get('title')}",
                    "conflict": conflict,
                })

    # For recurring shows, create parent and occurrences
    if show_data.recurrence_type == "weekly" and show_data.recurrence_interval >= 1:
        parent_id = str(uuid.uuid4())

        # NOTE: We intentionally do NOT auto-inherit the show_title's image
        # onto per-episode documents. Baking it in caused stale presenter
        # photos (e.g. Dan Lopez) to keep showing up on RDS/player/homepage
        # even after the show template was rebranded — the user then had to
        # manually overwrite every occurrence.
        # The RDS resolver (`_resolve_show_image_for_station`) still falls
        # back to the show_title's live image when the per-show `image`
        # field is empty, so shared cover art keeps working while a
        # per-episode upload always wins as an explicit override.

        # Create parent show (first occurrence)
        parent_doc = {
            "id": parent_id,
            "title": show_data.title,
            "description": show_data.description or "",
            "date": show_data.date,
            "start_time": show_data.start_time,
            "end_time": show_data.end_time,
            "status": show_data.status,
            "studio_id": show_data.studio_id,
            "presenter_ids": show_data.presenter_ids or [],
            "editor_id": current_user['id'],
            "team_id": team_id,
            "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
            "created_at": now,
            "updated_at": now,
            "recurrence_type": show_data.recurrence_type,
            "recurrence_interval": show_data.recurrence_interval,
            "recurrence_end_date": show_data.recurrence_end_date,
            "parent_show_id": None,  # This is the parent
            "is_recurring": True,
            "has_video": bool(show_data.has_video),
            "video_endpoint_id": show_data.video_endpoint_id,
            "video_embed_override": show_data.video_embed_override,
            "blocks_room": bool(show_data.blocks_room) if show_data.blocks_room is not None else True,
        }
        await db.shows.insert_one(parent_doc)
        
        # Generate occurrence dates (skip first as it's the parent)
        occurrence_dates = generate_occurrence_dates(
            show_data.date,
            show_data.recurrence_interval,
            show_data.recurrence_end_date
        )
        
        # Create child occurrences for future dates
        for occ_date in occurrence_dates[1:]:  # Skip first date (parent)
            occ_id = str(uuid.uuid4())
            occ_doc = {
                "id": occ_id,
                "title": show_data.title,
                "description": show_data.description or "",
                "date": occ_date,
                "start_time": show_data.start_time,
                "end_time": show_data.end_time,
                "status": show_data.status,
                "studio_id": show_data.studio_id,
                "presenter_ids": show_data.presenter_ids or [],
                "editor_id": current_user['id'],
                "team_id": team_id,
                "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
                "created_at": now,
                "updated_at": now,
                "recurrence_type": show_data.recurrence_type,
                "recurrence_interval": show_data.recurrence_interval,
                "recurrence_end_date": show_data.recurrence_end_date,
                "parent_show_id": parent_id,
                "is_recurring": True,
                "has_video": bool(show_data.has_video),
                "video_endpoint_id": show_data.video_endpoint_id,
                "video_embed_override": show_data.video_embed_override,
                "blocks_room": bool(show_data.blocks_room) if show_data.blocks_room is not None else True,
            }
            await db.shows.insert_one(occ_doc)
        
        parent_doc.pop('_id', None)
        
        # Add presenter info to response
        if parent_doc.get("presenter_ids"):
            parent_doc["presenters"] = await get_presenters_info(parent_doc["presenter_ids"], main_site_id=main_site_id, team_id=team_id)
        
        # Log show creation
        await log_action(
            action=f"Created recurring show: {show_data.title}",
            category="show",
            user_id=current_user['id'],
            user_name=current_user.get('name'),
            user_email=current_user.get('email'),
            team_id=team_id,
            main_site_id=main_site_id,
            ip_address=get_client_ip(request),
            target_type="show",
            target_id=parent_id,
            target_name=show_data.title,
            details={"recurring": True, "interval": show_data.recurrence_interval}
        )
        
        return parent_doc
    else:
        # Non-recurring show
        show_id = str(uuid.uuid4())
        show_doc = {
            "id": show_id,
            "title": show_data.title,
            "description": show_data.description or "",
            "date": show_data.date,
            "start_time": show_data.start_time,
            "end_time": show_data.end_time,
            "status": show_data.status,
            "studio_id": show_data.studio_id,
            "presenter_ids": show_data.presenter_ids or [],
            "editor_id": current_user['id'],
            "team_id": team_id,
            "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
            "created_at": now,
            "updated_at": now,
            "recurrence_type": "none",
            "recurrence_interval": 1,
            "recurrence_end_date": None,
            "parent_show_id": None,
            "is_recurring": False,
            "has_video": bool(show_data.has_video),
            "video_endpoint_id": show_data.video_endpoint_id,
            "video_embed_override": show_data.video_embed_override,
            "blocks_room": bool(show_data.blocks_room) if show_data.blocks_room is not None else True,
        }
        
        await db.shows.insert_one(show_doc)
        show_doc.pop('_id', None)
        
        # Add presenter info to response
        if show_doc.get("presenter_ids"):
            show_doc["presenters"] = await get_presenters_info(show_doc["presenter_ids"], main_site_id=main_site_id, team_id=team_id)
        
        # Log show creation
        await log_action(
            action=f"Created show: {show_data.title}",
            category="show",
            user_id=current_user['id'],
            user_name=current_user.get('name'),
            user_email=current_user.get('email'),
            team_id=team_id,
            main_site_id=main_site_id,
            ip_address=get_client_ip(request),
            target_type="show",
            target_id=show_id,
            target_name=show_data.title,
            details={"date": show_data.date, "start_time": show_data.start_time, "end_time": show_data.end_time}
        )
        
        return await _enrich_show_video_endpoint(show_doc)


@shows_router.get("/{show_id}", response_model=ShowResponse)
async def get_show(
    show_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    current_user: dict = Depends(get_current_user)
):
    """Get a single show (must be in user's main site or team)."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        show = await db.shows.find_one(
            {"id": show_id, "main_site_id": main_site_id},
            {"_id": 0}
        )
        # Legacy shows (pre-multisite) may have only ``team_id`` set. The
        # editor is still allowed to read/edit them when their team matches.
        if not show and current_user.get('team_id'):
            show = await db.shows.find_one(
                {"id": show_id, "team_id": current_user.get('team_id')},
                {"_id": 0}
            )
    else:
        show = await db.shows.find_one(
            {"id": show_id, "team_id": current_user.get('team_id')},
            {"_id": 0}
        )
    
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    # Get studio name if exists
    if show.get('studio_id'):
        studio = await db.studios.find_one({"id": show['studio_id']}, {"_id": 0})
        if studio:
            show['studio_name'] = studio['name']
    
    # Get presenter info
    if show.get('presenter_ids'):
        show['presenters'] = await get_presenters_info(show['presenter_ids'], main_site_id, current_user.get('team_id'))
    
    # Auto-push schedule to Radioplayer
    background_tasks.add_task(_trigger_radioplayer_schedule_push)
    
    return await _enrich_show_video_endpoint(show)


def _show_update_op(update_dict: dict) -> dict:
    """$set the changes; a new date or start time re-arms the empty-rundown notice."""
    op = {"$set": update_dict}
    if "date" in update_dict or "start_time" in update_dict:
        op["$unset"] = {"empty_rundown_notified_at": ""}
    return op


@shows_router.put("/{show_id}", response_model=ShowResponse)
async def update_show(
    show_id: str,
    request: Request,
    show_data: ShowUpdate,
    background_tasks: BackgroundTasks,
    update_all: bool = Query(default=False, description="Update all occurrences of recurring show"),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Update a show. For recurring shows, can update just this one or all occurrences."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id', '')
    
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
        if not show and current_user.get('team_id'):
            # Legacy shows that pre-date main_site_id — fall back to team scope.
            show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    update_dict = {k: v for k, v in show_data.model_dump().items() if v is not None and k != 'update_all_occurrences'}
    # Allow explicitly clearing video_endpoint_id / video_embed_override when
    # the editor unchecks "Send to Video Endpoint" or picks "— Pick endpoint —".
    raw = show_data.model_dump(exclude_unset=True)
    if 'video_endpoint_id' in raw and raw['video_endpoint_id'] in (None, ''):
        update_dict['video_endpoint_id'] = None
    if 'video_embed_override' in raw and raw['video_embed_override'] in (None, ''):
        update_dict['video_embed_override'] = None
    update_dict["updated_at"] = datetime.now(timezone.utc).isoformat()

    # Handle presenter_ids - allow setting to empty list
    if show_data.presenter_ids is not None:
        update_dict["presenter_ids"] = show_data.presenter_ids

    # Room conflict check — if the studio/date/time/blocks_room changed and
    # the resulting slot blocks the room, look for overlapping bookings +
    # other shows and reject with a 409 conflict payload.
    merged_show = {**show, **update_dict}
    if merged_show.get("studio_id") and (merged_show.get("blocks_room") is not False):
        from routers.bookings import find_room_conflict, _combine_show_datetime
        s_start = _combine_show_datetime(merged_show.get("date"), merged_show.get("start_time"))
        s_end = _combine_show_datetime(merged_show.get("date"), merged_show.get("end_time"))
        if s_start and s_end and s_start < s_end:
            conflict = await find_room_conflict(
                merged_show["studio_id"], s_start.isoformat(), s_end.isoformat(),
                blocks_room=True, exclude_show_id=show_id,
                main_site_id=main_site_id, team_id=team_id,
            )
            if conflict:
                raise HTTPException(status_code=409, detail={
                    "message": f"Room is already booked ({conflict['type']}): {conflict.get('title')}",
                    "conflict": conflict,
                })
    
    # Remove date from update_dict if updating all (each occurrence has different date)
    if update_all and 'date' in update_dict:
        del update_dict['date']
    
    if update_all and show.get('is_recurring'):
        # Update this show and all related occurrences
        parent_id = show.get('parent_show_id') or show_id
        
        # Build query based on context
        if main_site_id:
            update_query = {
                "main_site_id": main_site_id,
                "$or": [
                    {"id": parent_id},
                    {"parent_show_id": parent_id}
                ]
            }
        else:
            update_query = {
                "team_id": current_user.get('team_id'),
                "$or": [
                    {"id": parent_id},
                    {"parent_show_id": parent_id}
                ]
            }
        
        await db.shows.update_many(update_query, _show_update_op(update_dict))
    else:
        # Update only this show
        await db.shows.update_one(
            {"id": show_id},
            _show_update_op(update_dict)
        )
    
    updated_show = await db.shows.find_one({"id": show_id}, {"_id": 0})
    
    # Get studio name if exists
    if updated_show.get('studio_id'):
        studio = await db.studios.find_one({"id": updated_show['studio_id']}, {"_id": 0})
        if studio:
            updated_show['studio_name'] = studio['name']
    
    # Get presenter info
    if updated_show.get('presenter_ids'):
        updated_show['presenters'] = await get_presenters_info(updated_show['presenter_ids'], main_site_id, team_id)
    
    # Log show update
    await log_action(
        action=f"Updated show: {updated_show.get('title', 'Unknown')}",
        category="show",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=team_id,
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="show",
        target_id=show_id,
        target_name=updated_show.get('title'),
        details={"update_all": update_all, "fields_changed": list(update_dict.keys())}
    )
    
    # Auto-push schedule to Radioplayer
    background_tasks.add_task(_trigger_radioplayer_schedule_push)
    
    return await _enrich_show_video_endpoint(updated_show)


@shows_router.delete("/{show_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_show(
    show_id: str,
    request: Request,
    background_tasks: BackgroundTasks,
    delete_all: bool = Query(default=False, description="Delete all occurrences of recurring show"),
    current_user: dict = Depends(require_admin)
):
    """Delete a show. Admin only. For recurring shows, can delete just this one or all occurrences."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id', '')
    
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    if delete_all and show.get('is_recurring'):
        # Delete this show and all related occurrences
        parent_id = show.get('parent_show_id') or show_id
        
        # Build query based on context
        if main_site_id:
            context_query = {
                "main_site_id": main_site_id,
                "$or": [
                    {"id": parent_id},
                    {"parent_show_id": parent_id}
                ]
            }
        else:
            context_query = {
                "team_id": team_id,
                "$or": [
                    {"id": parent_id},
                    {"parent_show_id": parent_id}
                ]
            }
        
        # Get all shows to delete
        shows_to_delete = await db.shows.find(context_query, {"_id": 0}).to_list(1000)
        
        show_ids = [s['id'] for s in shows_to_delete]
        
        # Delete rundown items for all shows
        await db.rundown_items.delete_many({"show_id": {"$in": show_ids}})
        
        # Delete all shows
        await db.shows.delete_many(context_query)
    else:
        # Delete only this show
        await db.shows.delete_one({"id": show_id})
        await db.rundown_items.delete_many({"show_id": show_id})

    # Log show deletion
    await log_action(
        action=f"Deleted show: {show.get('title', 'Unknown')}",
        category="show",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=team_id,
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="show",
        target_id=show_id,
        target_name=show.get('title'),
        details={"delete_all": delete_all, "recurring": show.get('is_recurring', False)}
    )

    # Auto-push schedule to Radioplayer
    background_tasks.add_task(_trigger_radioplayer_schedule_push)


# ============== RECURRENCE SETTINGS ==============

@shows_router.put("/{show_id}/recurrence", response_model=ShowResponse)
async def update_recurrence_settings(
    show_id: str,
    request: Request,
    recurrence_interval: Optional[int] = Query(None, ge=1, le=4, description="Repeat every N weeks"),
    recurrence_end_date: Optional[str] = Query(None, description="End date YYYY-MM-DD or 'none' to clear"),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Update recurrence settings for a recurring show (applies to all occurrences)."""
    # Scope: prefer main_site_id header (network/system admins have no
    # team_id, so a plain team_id match returns 404 for them).
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')

    if main_site_id:
        show_query = {"id": show_id, "main_site_id": main_site_id}
    else:
        show_query = {"id": show_id, "team_id": team_id}

    show = await db.shows.find_one(show_query)
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")

    if not show.get('is_recurring'):
        raise HTTPException(status_code=400, detail="This show is not recurring")

    parent_id = show.get('parent_show_id') or show_id
    now = datetime.now(timezone.utc).isoformat()

    update_dict = {"updated_at": now}

    if recurrence_interval is not None:
        update_dict["recurrence_interval"] = recurrence_interval

    if recurrence_end_date is not None:
        if recurrence_end_date.lower() == 'none':
            update_dict["recurrence_end_date"] = None
        else:
            update_dict["recurrence_end_date"] = recurrence_end_date

    # Update all occurrences — scope by the same field we matched on.
    if main_site_id:
        bulk_scope = {"main_site_id": main_site_id}
    else:
        bulk_scope = {"team_id": team_id}

    await db.shows.update_many(
        {
            **bulk_scope,
            "$or": [
                {"id": parent_id},
                {"parent_show_id": parent_id}
            ]
        },
        {"$set": update_dict}
    )

    updated_show = await db.shows.find_one({"id": show_id}, {"_id": 0})
    return await _enrich_show_video_endpoint(updated_show)


@shows_router.post("/{show_id}/stop-recurrence")
async def stop_recurrence(
    show_id: str,
    request: Request,
    delete_future: bool = Query(default=True, description="Delete future occurrences"),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Stop a recurring show from repeating. Optionally delete future occurrences."""
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')
    scope = {"main_site_id": main_site_id} if main_site_id else {"team_id": team_id}

    show = await db.shows.find_one({"id": show_id, **scope})
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    if not show.get('is_recurring'):
        raise HTTPException(status_code=400, detail="This show is not recurring")
    
    parent_id = show.get('parent_show_id') or show_id
    now = format_datetime_brussels()
    today = today_brussels()
    
    current_show_deleted = False
    
    if delete_future:
        # Delete all future occurrences (keep past and today's)
        future_shows = await db.shows.find(
            {
                **scope,
                "date": {"$gt": today},
                "$or": [
                    {"id": parent_id},
                    {"parent_show_id": parent_id}
                ]
            },
            {"id": 1}
        ).to_list(1000)
        
        future_ids = [s['id'] for s in future_shows]
        
        # Check if current show will be deleted
        if show_id in future_ids:
            current_show_deleted = True
        
        if future_ids:
            await db.rundown_items.delete_many({"show_id": {"$in": future_ids}})
            await db.shows.delete_many({"id": {"$in": future_ids}})
    
    # Mark all remaining occurrences as non-recurring
    await db.shows.update_many(
        {
            **scope,
            "$or": [
                {"id": parent_id},
                {"parent_show_id": parent_id}
            ]
        },
        {
            "$set": {
                "is_recurring": False,
                "recurrence_type": "none",
                "recurrence_interval": 1,
                "recurrence_end_date": None,
                "parent_show_id": None,
                "updated_at": now
            }
        }
    )
    
    if current_show_deleted:
        # Return a special response indicating the show was deleted
        return {"deleted": True, "message": "This show was a future occurrence and has been deleted"}
    
    updated_show = await db.shows.find_one({"id": show_id}, {"_id": 0})
    if updated_show:
        updated_show["deleted"] = False
        return await _enrich_show_video_endpoint(updated_show)
    
    return {"deleted": True, "message": "Show not found after update"}


@shows_router.post("/{show_id}/enable-recurrence", response_model=ShowResponse)
async def enable_recurrence(
    show_id: str,
    request: Request,
    recurrence_interval: int = Query(1, ge=1, le=4, description="Repeat every N weeks"),
    recurrence_end_date: Optional[str] = Query(None, description="End date YYYY-MM-DD or None for 1 year"),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Convert a non-recurring show into a recurring show and generate future occurrences."""
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')
    scope = {"main_site_id": main_site_id} if main_site_id else {"team_id": team_id}

    show = await db.shows.find_one({"id": show_id, **scope})
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    if show.get('is_recurring'):
        raise HTTPException(status_code=400, detail="This show is already recurring")
    
    now = datetime.now(timezone.utc).isoformat()
    # Inherit the original show's team_id when the admin has none —
    # keeps child occurrences scoped consistently.
    team_id = team_id or show.get('team_id')
    
    # This show becomes the parent
    parent_id = show_id
    
    # Update the original show to be the parent of the recurring series
    await db.shows.update_one(
        {"id": show_id},
        {
            "$set": {
                "is_recurring": True,
                "recurrence_type": "weekly",
                "recurrence_interval": recurrence_interval,
                "recurrence_end_date": recurrence_end_date,
                "parent_show_id": None,
                "updated_at": now
            }
        }
    )
    
    # Generate future occurrence dates (skip the first one as it's the original show)
    all_dates = generate_occurrence_dates(
        show['date'], 
        recurrence_interval, 
        recurrence_end_date
    )
    future_dates = all_dates[1:]  # Skip the original show's date
    
    # Create future occurrences
    if future_dates:
        # NOTE: New occurrences no longer inherit the show_title's image.
        # The RDS/player/homepage resolver walks show_title → show → cache
        # at read-time, so uploading the cover art to the show template
        # keeps every occurrence in sync. Per-episode uploads still win as
        # an explicit override. Baking the template image into each
        # occurrence caused stale presenter photos to stick after a
        # rebrand — see the note in create_show.
        # Copy the parent's existing per-show image if the user already
        # uploaded one; otherwise leave `image` unset so the fallback runs.
        show_image = show.get('image')

        child_docs = []
        for date in future_dates:
            child_doc = {
                "id": str(uuid.uuid4()),
                "title": show['title'],
                "description": show.get('description', ''),
                "date": date,
                "start_time": show['start_time'],
                "end_time": show['end_time'],
                "status": show.get('status', 'draft'),
                "studio_id": show.get('studio_id'),
                "presenter_ids": show.get('presenter_ids', []),
                "editor_id": show.get('editor_id'),
                "team_id": team_id,
                "created_at": now,
                "updated_at": now,
                "recurrence_type": "weekly",
                "recurrence_interval": recurrence_interval,
                "recurrence_end_date": recurrence_end_date,
                "parent_show_id": parent_id,
                "is_recurring": True,
            }
            if show_image:
                # Only propagate an image the parent explicitly owns.
                child_doc["image"] = show_image
            child_docs.append(child_doc)
        
        if child_docs:
            await db.shows.insert_many(child_docs)
    
    updated_show = await db.shows.find_one({"id": show_id}, {"_id": 0})
    return await _enrich_show_video_endpoint(updated_show)


# ============== RUNDOWN ROUTES ==============

@shows_router.get("/{show_id}/rundown", response_model=List[RundownItemResponse])
async def get_rundown(
    show_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get rundown items for a show."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    items = await db.rundown_items.find(
        {"show_id": show_id},
        {"_id": 0}
    ).sort("order", 1).to_list(1000)
    return items


def resolve_avatar_url(avatar: dict) -> str:
    """Resolve avatar URL from avatar object. Returns the uploaded photo or None."""
    from services.avatars import avatar_url_of
    return avatar_url_of({"avatar": avatar}) if isinstance(avatar, dict) else None


async def _get_user_attribution(user: dict) -> dict:
    """Build a compact user attribution dict for rundown items."""
    avatar = user.get("avatar") or {}
    return {
        "id": user["id"],
        "name": user.get("name", "Unknown"),
        "avatar_url": resolve_avatar_url(avatar)
    }


@shows_router.post("/{show_id}/rundown", response_model=RundownItemResponse, status_code=status.HTTP_201_CREATED)
async def create_rundown_item(
    show_id: str,
    request: Request,
    item_data: RundownItemCreate,
    current_user: dict = Depends(get_current_user)
):
    """Add a rundown item. Allowed for editors, admins, and show members."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    # Allow editors/admins OR show members
    role = current_user.get("role", "viewer")
    is_member = current_user["id"] in (show.get("members") or [])
    if role not in ("admin", "editor") and not is_member:
        raise HTTPException(status_code=403, detail="Not authorized to edit this rundown")
    
    existing = await db.rundown_items.find({"show_id": show_id}, {"_id": 0, "id": 1, "order": 1}).sort("order", 1).to_list(1000)
    if item_data.position is None or item_data.position >= len(existing):
        next_order = (existing[-1]["order"] + 1) if existing else 0
    else:
        # Insert above / below a block: renumber so the new one slots in.
        next_order = max(0, item_data.position)
        for n, it in enumerate(existing):
            want = n if n < next_order else n + 1
            if it.get("order") != want:
                await db.rundown_items.update_one({"id": it["id"]}, {"$set": {"order": want}})

    item_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    
    # Fetch full user for avatar info
    full_user = await db.users.find_one({"id": current_user["id"]}, {"_id": 0}) or current_user
    attribution = await _get_user_attribution(full_user)
    
    item_doc = {
        "id": item_id,
        "show_id": show_id,
        "type": item_data.type,
        "title": item_data.title,
        "notes": item_data.notes or "",
        "duration": item_data.duration or "",
        "order": next_order,
        "created_at": now,
        "created_by": attribution,
        "last_edited_by": attribution
    }
    
    await db.rundown_items.insert_one(item_doc)
    item_doc.pop('_id', None)

    # Broadcast WebSocket event
    if item_data.position is None:
        await ws_manager.broadcast(f"show_{show_id}", {
            "type": "item_created",
            "item": item_doc,
            "user": attribution
        })
    else:
        items = await db.rundown_items.find({"show_id": show_id}, {"_id": 0}).sort("order", 1).to_list(1000)
        await ws_manager.broadcast(f"show_{show_id}", {
            "type": "items_reordered", "item_ids": [i["id"] for i in items], "items": items, "user": attribution,
        })

    return item_doc


# ============== PLAYLIST IMPORT ==============

@shows_router.post("/{show_id}/rundown/import")
async def import_playlist(
    show_id: str,
    request: Request,
    file: UploadFile = File(...),
    source: str = Query("powerstudio"),
    mode: str = Query("append", pattern="^(append|replace)$"),
    preview: bool = Query(False),
    current_user: dict = Depends(get_current_user),
):
    """Read a playout playlist (PDF) and turn it into rundown blocks.
    preview=true only returns the blocks; otherwise they are added at the end
    (append) or replace the whole rundown (replace)."""
    from services.playlist_import import PlaylistError, parse

    main_site_id = await get_main_site_id_from_header(request)
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    role = current_user.get("role", "viewer")
    is_member = current_user["id"] in (show.get("members") or []) or current_user["id"] in (show.get("presenter_ids") or [])
    if role not in ("admin", "editor") and not is_member:
        from services.auth import _role_allows
        if not await _role_allows(request, current_user, ("admin", "news_admin", "editor")):
            raise HTTPException(status_code=403, detail="Not authorized to edit this rundown")

    data = await file.read(10 * 1024 * 1024 + 1)
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="That file is too big for a playlist (max 10 MB).")
    try:
        result = parse(source, data)
    except PlaylistError as e:
        raise HTTPException(status_code=400, detail=str(e))
    if preview:
        return result

    full_user = await db.users.find_one({"id": current_user["id"]}, {"_id": 0}) or current_user
    attribution = await _get_user_attribution(full_user)
    if mode == "replace":
        await db.rundown_items.delete_many({"show_id": show_id})
        start = 0
    else:
        last = await db.rundown_items.find_one({"show_id": show_id}, sort=[("order", -1)])
        start = (last["order"] + 1) if last else 0
    now = datetime.now(timezone.utc).isoformat()
    docs = [{
        "id": str(uuid.uuid4()), "show_id": show_id, "type": it["type"], "title": it["title"],
        "notes": it["notes"], "duration": it["duration"], "order": start + n, "created_at": now,
        "created_by": attribution, "last_edited_by": attribution, "created_via": f"import:{source}",
    } for n, it in enumerate(result["items"])]
    if docs:
        await db.rundown_items.insert_many([dict(d) for d in docs])
    items = await db.rundown_items.find({"show_id": show_id}, {"_id": 0}).sort("order", 1).to_list(1000)
    await ws_manager.broadcast(f"show_{show_id}", {
        "type": "items_reordered", "item_ids": [i["id"] for i in items], "items": items, "user": attribution,
    })
    return {**result, "imported": len(docs), "rundown": items}


@shows_router.put("/{show_id}/rundown/reorder", response_model=List[RundownItemResponse])
async def reorder_rundown(
    show_id: str,
    reorder_data: ReorderRequest,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Reorder rundown items (drag and drop). Same people who may add or
    change items: editors, admins and the show's own team."""
    # Look the show up in the open site, like the other rundown routes; the
    # old team-only lookup missed every show of a main site (404 on drag).
    main_site_id = await get_main_site_id_from_header(request)
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")

    from services.auth import _role_allows
    is_member = current_user["id"] in (show.get("members") or []) or current_user["id"] in (show.get("presenter_ids") or [])
    if not is_member and current_user.get("role") not in ("admin", "editor") \
            and not await _role_allows(request, current_user, ("admin", "news_admin", "editor")):
        raise HTTPException(status_code=403, detail="Not authorized to edit this rundown")

    # Only this show's items; the rest of the list keeps its place behind them.
    known = {i["id"] for i in await db.rundown_items.find({"show_id": show_id}, {"_id": 0, "id": 1}).to_list(1000)}
    ids = [i for i in dict.fromkeys(reorder_data.item_ids) if i in known]
    for index, item_id in enumerate(ids):
        await db.rundown_items.update_one(
            {"id": item_id, "show_id": show_id},
            {"$set": {"order": index}}
        )
    
    items = await db.rundown_items.find(
        {"show_id": show_id},
        {"_id": 0}
    ).sort("order", 1).to_list(1000)
    
    # Broadcast WebSocket event for legacy shows
    await ws_manager.broadcast(f"show_{show_id}", {
        "type": "items_reordered",
        "item_ids": reorder_data.item_ids,
        "items": items,
        "user": {"id": current_user['id'], "name": current_user.get('name')}
    })
    
    return items


@shows_router.put("/{show_id}/rundown/{item_id}", response_model=RundownItemResponse)
async def update_rundown_item(
    show_id: str,
    item_id: str,
    request: Request,
    item_data: RundownItemUpdate,
    current_user: dict = Depends(get_current_user)
):
    """Update a rundown item. Allowed for editors, admins, and show members."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    # Allow editors/admins OR show members
    role = current_user.get("role", "viewer")
    is_member = current_user["id"] in (show.get("members") or [])
    if role not in ("admin", "editor") and not is_member:
        raise HTTPException(status_code=403, detail="Not authorized to edit this rundown")
    
    item = await db.rundown_items.find_one({"id": item_id, "show_id": show_id})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    
    update_dict = {k: v for k, v in item_data.model_dump().items() if v is not None}
    
    # Add editor attribution
    full_user = await db.users.find_one({"id": current_user["id"]}, {"_id": 0}) or current_user
    attribution = await _get_user_attribution(full_user)
    update_dict["last_edited_by"] = attribution
    
    if update_dict:
        await db.rundown_items.update_one(
            {"id": item_id},
            {"$set": update_dict}
        )
    
    updated_item = await db.rundown_items.find_one({"id": item_id}, {"_id": 0})
    
    # Broadcast WebSocket event
    await ws_manager.broadcast(f"show_{show_id}", {
        "type": "item_updated",
        "item": updated_item,
        "user": attribution
    })
    
    return updated_item


@shows_router.delete("/{show_id}/rundown/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_rundown_item(
    show_id: str,
    item_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Delete a rundown item. Allowed for editors, admins, and show members."""
    main_site_id = await get_main_site_id_from_header(request)

    if main_site_id:
        show = await db.shows.find_one({"id": show_id, "main_site_id": main_site_id})
    else:
        show = await db.shows.find_one({"id": show_id, "team_id": current_user.get('team_id')})

    if not show:
        raise HTTPException(status_code=404, detail="Show not found")

    # Allow editors/admins OR show members
    role = current_user.get("role", "viewer")
    is_member = current_user["id"] in (show.get("members") or [])
    if role not in ("admin", "editor") and not is_member:
        raise HTTPException(status_code=403, detail="Not authorized to delete this rundown item")

    result = await db.rundown_items.delete_one({"id": item_id, "show_id": show_id})
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Item not found")
    
    # Broadcast WebSocket event
    await ws_manager.broadcast(f"show_{show_id}", {
        "type": "item_deleted",
        "item_id": item_id,
        "user": {"id": current_user['id'], "name": current_user.get('name')}
    })


# ============== SHOW RUNDOWN PRINT VIEW ==============


async def _build_rundown_html(show: dict, pdf: bool = False, is_public: bool = False) -> str:
    """Shared helper that builds the Clara-styled rundown HTML for a given show doc.

    Used by both the authenticated print endpoint and the public share-link
    endpoint — the only difference is the "SHOW RUNDOWN" eyebrow label and
    the subtle "Shared view" footer badge when `is_public=True`.
    """
    team_id = show.get("team_id")

    # Fetch presenters (fallback to the parent show_title's defaults)
    presenter_ids = show.get("presenter_ids") or []
    if not presenter_ids:
        title_doc = await db.show_titles.find_one(
            {"name": show.get("title"), "team_id": team_id},
            {"_id": 0, "default_presenter_ids": 1}
        )
        if title_doc:
            presenter_ids = title_doc.get("default_presenter_ids", [])
    presenters = await get_presenters_info(
        presenter_ids,
        main_site_id=show.get("main_site_id"),
        team_id=team_id,
    ) if presenter_ids else []

    items = await db.rundown_items.find(
        {"show_id": show["id"]},
        {"_id": 0}
    ).sort("order", 1).to_list(1000)

    for item in items:
        media_attachments = await db.rundown_item_media.find(
            {"rundown_item_id": item["id"]},
            {"_id": 0}
        ).to_list(100)
        item["media"] = []
        for attachment in media_attachments:
            asset = await db.media_assets.find_one(
                {"id": attachment["media_asset_id"]},
                {"_id": 0}
            )
            if asset:
                item["media"].append(asset)

    now = datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')
    status_labels = {"draft": "Draft", "scheduled": "Scheduled", "completed": "Completed"}

    def _parse_hms(s):
        if not s:
            return 0
        try:
            parts = [int(p) for p in str(s).split(":")]
            if len(parts) == 2:
                return parts[0] * 60 + parts[1]
            if len(parts) == 3:
                return parts[0] * 3600 + parts[1] * 60 + parts[2]
        except Exception:
            return 0
        return 0

    def _hhmm_to_seconds(s):
        if not s:
            return None
        try:
            parts = [int(p) for p in str(s).split(":")]
            if len(parts) >= 2:
                return parts[0] * 3600 + parts[1] * 60
        except Exception:
            return None
        return None

    def _fmt_hhmm(secs):
        secs = secs % (24 * 3600)
        h = secs // 3600
        m = (secs % 3600) // 60
        return f"{h:02d}:{m:02d}"

    show_start_s = _hhmm_to_seconds(show.get("start_time")) or 0
    cursor_s = show_start_s

    items_html = ""
    for idx, item in enumerate(items, 1):
        media_html = ""
        if item.get("media"):
            media_links = ", ".join([f'{m["title"]} ({m["kind"]})' for m in item["media"]])
            media_html = f'<div class="media-attachments">{media_links}</div>'
        notes_html = item.get("notes", "").replace("\n", "<br>") if item.get("notes") else "-"
        start_hhmm = _fmt_hhmm(cursor_s)
        duration_raw = item.get("duration") or ""
        duration_s = _parse_hms(duration_raw) if ":" in str(duration_raw) else 0
        if duration_s:
            cursor_s += duration_s
        duration_display = duration_raw or "-"
        items_html += f'''
        <tr>
            <td class="order">{idx}</td>
            <td class="start-time">{start_hhmm}</td>
            <td class="type"><span class="type-badge">{(item.get("type") or "-").upper()}</span></td>
            <td class="title">{item.get("title", "-")}</td>
            <td class="duration">{duration_display}</td>
            <td class="notes">{notes_html}{media_html}</td>
        </tr>
        '''

    # Presenter chips html
    presenter_chips = ""
    for p in presenters:
        avatar_url = p.get("avatar_url") or ""
        initial = (p.get("name") or "?")[:1].upper()
        if avatar_url:
            if avatar_url.startswith("/uploads/"):
                avatar_url = f"https://clr.koodh.com{avatar_url}"
            avatar_el = f'<img src="{avatar_url}" alt="{p.get("name","")}" />'
        else:
            avatar_el = f'<div class="presenter-initial">{initial}</div>'
        presenter_chips += f'<div class="presenter-chip">{avatar_el}<span>{p.get("name","Presenter")}</span></div>'
    if not presenter_chips:
        presenter_chips = '<div class="presenter-empty">No presenters assigned</div>'

    return generate_print_html(
        show=show,
        items_html=items_html,
        now=now,
        status_labels=status_labels,
        presenter_chips=presenter_chips,
        auto_print=bool(pdf),
        is_public=bool(is_public),
    )


@shows_router.get("/{show_id}/rundown/print", response_class=HTMLResponse)
async def get_show_rundown_print_view(
    show_id: str,
    token: Optional[str] = None,
    pdf: Optional[int] = 0
):
    """Get print-friendly HTML view of a show's rundown. Supports token in query param.
    When ?pdf=1 is passed, the page auto-triggers window.print() on load so the user
    lands directly on the browser's "Save as PDF" dialog.
    """
    # The token comes in the URL (a print tab can't send headers); same checks as any API call.
    from services.auth import validate_query_token
    current_user = await validate_query_token(token)

    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')},
        {"_id": 0}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")

    html = await _build_rundown_html(show, pdf=bool(pdf), is_public=False)
    return HTMLResponse(content=html)


# ---- Public share-link endpoints ----

@shows_router.post("/{show_id}/rundown-share")
async def create_rundown_share_link(
    show_id: str,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Generate (or reuse) a public share token for this show's rundown. Guests
    hitting `/api/public/rundown/{token}` get the Clara-styled HTML view with
    no auth required."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')},
        {"_id": 0, "id": 1, "rundown_share_token": 1}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")

    token_val = show.get("rundown_share_token")
    if not token_val:
        token_val = uuid.uuid4().hex + uuid.uuid4().hex  # 64 chars, hard to guess
        await db.shows.update_one(
            {"id": show_id},
            {"$set": {
                "rundown_share_token": token_val,
                "rundown_share_created_at": datetime.now(timezone.utc).isoformat(),
            }}
        )
    return {
        "share_token": token_val,
        "public_url": f"https://clr.koodh.com/api/public/rundown/{token_val}",
    }


@shows_router.delete("/{show_id}/rundown-share", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_rundown_share_link(
    show_id: str,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Revoke the public share token so guests can no longer open the rundown."""
    result = await db.shows.update_one(
        {"id": show_id, "team_id": current_user.get('team_id')},
        {"$unset": {"rundown_share_token": "", "rundown_share_created_at": ""}}
    )
    if result.matched_count == 0:
        raise HTTPException(status_code=404, detail="Show not found")
    return None


@shows_router.get("/{show_id}/rundown-share")
async def get_rundown_share_link(
    show_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Return the existing share token (if any) without creating a new one.
    Lets the Show Detail header know whether to show "Share" or "Copy link"."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')},
        {"_id": 0, "rundown_share_token": 1}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    token_val = show.get("rundown_share_token")
    return {
        "share_token": token_val,
        "public_url": f"https://clr.koodh.com/api/public/rundown/{token_val}" if token_val else None,
    }


# ============== RUNDOWN-CONTENT ATTACHMENT ==============

@shows_router.get("/{show_id}/rundown/{item_id}/content", response_model=List[ContentItemResponse])
async def get_rundown_item_content(
    show_id: str,
    item_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Get content items attached to a rundown item."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    item = await db.rundown_items.find_one({"id": item_id, "show_id": show_id}, {"_id": 0})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    
    content_ids = item.get("content_ids", [])
    if not content_ids:
        return []
    
    content_items = []
    for cid in content_ids:
        content = await get_content_with_publish_statuses(cid, current_user.get('team_id'))
        if content:
            content_items.append(content)
    
    return content_items


@shows_router.put("/{show_id}/rundown/{item_id}/content")
async def attach_content_to_rundown(
    show_id: str,
    item_id: str,
    attach_data: AttachContentRequest,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Attach content items to a rundown item."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    item = await db.rundown_items.find_one({"id": item_id, "show_id": show_id})
    if not item:
        raise HTTPException(status_code=404, detail="Item not found")
    
    for content_id in attach_data.content_ids:
        content = await db.content_items.find_one(
            {"id": content_id, "team_id": current_user.get('team_id')}
        )
        if not content:
            raise HTTPException(status_code=404, detail=f"Content item {content_id} not found")
    
    await db.rundown_items.update_one(
        {"id": item_id},
        {"$set": {"content_ids": attach_data.content_ids}}
    )
    
    updated_item = await db.rundown_items.find_one({"id": item_id}, {"_id": 0})
    return updated_item


# ============== SHOW MEDIA ATTACHMENTS ==============

@shows_router.get("/{show_id}/media", response_model=List[RundownItemMediaResponse])
async def get_show_media(
    show_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Get all media attached to a show."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    attachments = await db.show_media.find(
        {"show_id": show_id},
        {"_id": 0}
    ).to_list(100)
    
    result = []
    for att in attachments:
        asset = await db.media_assets.find_one(
            {"id": att["media_asset_id"]},
            {"_id": 0}
        )
        if asset:
            uploader = await db.users.find_one({"id": asset.get("uploaded_by")}, {"_id": 0})
            asset["uploaded_by_name"] = uploader.get("name") if uploader else "Unknown"
        att["media_asset"] = asset
        result.append(att)
    
    return result


@shows_router.post("/{show_id}/media", response_model=List[RundownItemMediaResponse])
async def attach_media_to_show(
    show_id: str,
    attach_data: AttachMediaRequest,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Attach media assets to a show."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    for asset_id in attach_data.media_asset_ids:
        asset = await db.media_assets.find_one(
            {"id": asset_id, "team_id": current_user.get('team_id')}
        )
        if not asset:
            continue
        
        existing = await db.show_media.find_one({
            "show_id": show_id,
            "media_asset_id": asset_id
        })
        if existing:
            continue
        
        await db.show_media.insert_one({
            "id": str(uuid.uuid4()),
            "show_id": show_id,
            "media_asset_id": asset_id,
            "created_at": now
        })
    
    return await get_show_media(show_id, current_user)


@shows_router.delete("/{show_id}/media/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def detach_media_from_show(
    show_id: str,
    asset_id: str,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Detach a media asset from a show."""
    result = await db.show_media.delete_one({
        "show_id": show_id,
        "media_asset_id": asset_id
    })
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Attachment not found")


# ============== RUNDOWN ITEM MEDIA ==============

@shows_router.get("/{show_id}/rundown/{item_id}/media", response_model=List[RundownItemMediaResponse])
async def get_rundown_item_media(
    show_id: str,
    item_id: str,
    current_user: dict = Depends(get_current_user)
):
    """Get media attached to a rundown item."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    item = await db.rundown_items.find_one({"id": item_id, "show_id": show_id})
    if not item:
        raise HTTPException(status_code=404, detail="Rundown item not found")
    
    attachments = await db.rundown_item_media.find(
        {"rundown_item_id": item_id},
        {"_id": 0}
    ).to_list(100)
    
    result = []
    for att in attachments:
        asset = await db.media_assets.find_one(
            {"id": att["media_asset_id"]},
            {"_id": 0}
        )
        if asset:
            uploader = await db.users.find_one({"id": asset.get("uploaded_by")}, {"_id": 0})
            asset["uploaded_by_name"] = uploader.get("name") if uploader else "Unknown"
        att["media_asset"] = asset
        result.append(att)
    
    return result


@shows_router.post("/{show_id}/rundown/{item_id}/media", response_model=List[RundownItemMediaResponse])
async def attach_media_to_rundown_item(
    show_id: str,
    item_id: str,
    attach_data: AttachMediaRequest,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Attach media assets to a rundown item."""
    show = await db.shows.find_one(
        {"id": show_id, "team_id": current_user.get('team_id')}
    )
    if not show:
        raise HTTPException(status_code=404, detail="Show not found")
    
    item = await db.rundown_items.find_one({"id": item_id, "show_id": show_id})
    if not item:
        raise HTTPException(status_code=404, detail="Rundown item not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    for asset_id in attach_data.media_asset_ids:
        asset = await db.media_assets.find_one(
            {"id": asset_id, "team_id": current_user.get('team_id')}
        )
        if not asset:
            continue
        
        existing = await db.rundown_item_media.find_one({
            "rundown_item_id": item_id,
            "media_asset_id": asset_id
        })
        if existing:
            continue
        
        await db.rundown_item_media.insert_one({
            "id": str(uuid.uuid4()),
            "rundown_item_id": item_id,
            "media_asset_id": asset_id,
            "created_at": now
        })
    
    return await get_rundown_item_media(show_id, item_id, current_user)


@shows_router.delete("/{show_id}/rundown/{item_id}/media/{asset_id}", status_code=status.HTTP_204_NO_CONTENT)
async def detach_media_from_rundown_item(
    show_id: str,
    item_id: str,
    asset_id: str,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Detach a media asset from a rundown item."""
    result = await db.rundown_item_media.delete_one({
        "rundown_item_id": item_id,
        "media_asset_id": asset_id
    })
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="Attachment not found")


def generate_print_html(
    show: dict,
    items_html: str,
    now: str,
    status_labels: dict,
    presenter_chips: str = "",
    auto_print: bool = False,
    is_public: bool = False,
) -> str:
    """Generate print-friendly HTML for rundown — Clara-blue overview style."""
    # Format date nicely (DD MMM YYYY) if ISO
    raw_date = show.get("date", "")
    date_display = raw_date
    try:
        if raw_date:
            dt = datetime.fromisoformat(str(raw_date))
            date_display = dt.strftime("%A %d %B %Y")
    except Exception:
        pass

    status_key = show.get("status", "draft")
    status_label = status_labels.get(status_key, "Draft")
    auto_print_js = (
        '<script>window.addEventListener("load", () => setTimeout(() => window.print(), 300));</script>'
        if auto_print else ''
    )
    eyebrow_label = "Shared rundown" if is_public else "Show Rundown"
    footer_tag = "Shared via Clara · clr.koodh.com" if is_public else "Clara · clr.koodh.com"
    return f'''
    <!DOCTYPE html>
    <html lang="nl">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>Rundown — {show.get("title", "Untitled")}</title>
        <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
        <style>
            * {{ margin: 0; padding: 0; box-sizing: border-box; }}
            :root {{
                --clara-blue: #7380b6;
                --clara-blue-dark: #5f6ca3;
                --clara-blue-soft: #eef0f8;
                --clara-ink: #1a1f36;
                --clara-muted: #6b7280;
                --clara-line: #e5e7eb;
            }}
            html, body {{ background: #f5f6f8; }}
            body {{
                font-family: 'Outfit', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
                font-size: 11pt; line-height: 1.55; color: var(--clara-ink); padding: 24px;
            }}
            .page {{
                max-width: 900px; margin: 0 auto; background: white;
                border-radius: 20px; padding: 40px 44px;
                box-shadow: 0 1px 2px rgba(15,23,42,.04), 0 20px 40px rgba(15,23,42,.08);
            }}
            .toolbar {{
                max-width: 900px; margin: 0 auto 16px; display: flex; gap: 8px; justify-content: flex-end;
            }}
            .btn {{
                display: inline-flex; align-items: center; gap: 6px;
                background: var(--clara-blue); color: white; border: none;
                padding: 9px 18px; border-radius: 999px; font-family: inherit;
                font-size: 13px; font-weight: 500; cursor: pointer;
                box-shadow: 0 4px 12px rgba(115,128,182,.3);
            }}
            .btn:hover {{ background: var(--clara-blue-dark); }}
            .btn.ghost {{
                background: white; color: var(--clara-ink);
                box-shadow: 0 1px 2px rgba(15,23,42,.06); border: 1px solid var(--clara-line);
            }}
            .btn.ghost:hover {{ background: var(--clara-blue-soft); color: var(--clara-blue-dark); }}

            .brand {{
                display: flex; align-items: center; justify-content: space-between;
                padding-bottom: 20px; border-bottom: 1px solid var(--clara-line); margin-bottom: 28px;
            }}
            .brand-left {{ display: flex; align-items: center; gap: 14px; }}
            .brand img {{ height: 36px; width: auto; object-fit: contain; }}
            .brand-wordmark {{ font-size: 18px; font-weight: 700; letter-spacing: -0.01em; color: var(--clara-ink); }}
            .brand-wordmark .light {{ font-weight: 300; color: var(--clara-blue); margin-left: 4px; }}
            .brand-date {{ font-size: 12px; color: var(--clara-muted); font-weight: 500; }}

            .hero {{ margin-bottom: 32px; }}
            .hero-eyebrow {{
                display: inline-block; font-size: 11px; letter-spacing: 0.08em;
                font-weight: 600; text-transform: uppercase; color: var(--clara-blue);
                background: var(--clara-blue-soft); padding: 5px 12px; border-radius: 999px;
                margin-bottom: 14px;
            }}
            .show-title {{
                font-size: 32pt; font-weight: 700; letter-spacing: -0.02em;
                color: var(--clara-ink); line-height: 1.1; margin-bottom: 18px;
            }}
            .meta-grid {{
                display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
                gap: 20px; margin-top: 20px;
            }}
            .meta-cell .label {{
                font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase;
                color: var(--clara-muted); font-weight: 600; margin-bottom: 4px;
            }}
            .meta-cell .value {{ font-size: 14px; font-weight: 500; color: var(--clara-ink); }}
            .status-badge {{
                display: inline-block; padding: 4px 12px; border-radius: 999px;
                font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em;
            }}
            .status-draft {{ background: #f4f4f5; color: #71717a; }}
            .status-scheduled {{ background: var(--clara-blue-soft); color: var(--clara-blue-dark); }}
            .status-completed {{ background: #dcfce7; color: #16a34a; }}

            .presenters {{ margin-top: 24px; }}
            .presenters-label {{
                font-size: 10px; letter-spacing: 0.06em; text-transform: uppercase;
                color: var(--clara-muted); font-weight: 600; margin-bottom: 10px;
            }}
            .presenters-row {{ display: flex; flex-wrap: wrap; gap: 10px; }}
            .presenter-chip {{
                display: inline-flex; align-items: center; gap: 8px;
                padding: 5px 14px 5px 5px; background: var(--clara-blue-soft);
                border-radius: 999px; font-size: 13px; font-weight: 500; color: var(--clara-ink);
            }}
            .presenter-chip img {{
                width: 28px; height: 28px; border-radius: 50%; object-fit: cover;
                border: 2px solid white;
            }}
            .presenter-initial {{
                width: 28px; height: 28px; border-radius: 50%;
                background: linear-gradient(135deg, var(--clara-blue), var(--clara-blue-dark));
                color: white; display: flex; align-items: center; justify-content: center;
                font-size: 12px; font-weight: 600;
            }}
            .presenter-empty {{ color: var(--clara-muted); font-style: italic; font-size: 13px; }}

            .section-title {{
                font-size: 16px; font-weight: 700; color: var(--clara-ink);
                margin-top: 32px; margin-bottom: 14px;
                display: flex; align-items: center; gap: 10px;
            }}
            .section-title::before {{
                content: ''; width: 3px; height: 18px; background: var(--clara-blue); border-radius: 2px;
            }}

            .rundown-table {{ width: 100%; border-collapse: collapse; }}
            .rundown-table thead th {{
                background: var(--clara-blue-soft); padding: 11px 10px; text-align: left;
                font-weight: 600; font-size: 10px; text-transform: uppercase;
                letter-spacing: 0.06em; color: var(--clara-blue-dark);
                border-bottom: 2px solid var(--clara-blue);
            }}
            .rundown-table thead th:first-child {{ border-top-left-radius: 10px; }}
            .rundown-table thead th:last-child {{ border-top-right-radius: 10px; }}
            .rundown-table td {{
                padding: 14px 10px; border-bottom: 1px solid var(--clara-line);
                vertical-align: top; font-size: 11pt;
            }}
            .rundown-table tr:last-child td {{ border-bottom: none; }}
            .rundown-table tr:nth-child(even) td {{ background: #fafbfc; }}
            .order {{ width: 36px; text-align: center; font-weight: 600; color: var(--clara-blue); }}
            .start-time {{
                width: 68px; font-family: 'JetBrains Mono', ui-monospace, monospace;
                font-size: 10.5pt; color: var(--clara-blue-dark); font-weight: 600;
            }}
            .type {{ width: 90px; }}
            .type-badge {{
                display: inline-block; padding: 3px 9px; border-radius: 6px; font-size: 9pt;
                font-weight: 600; background: var(--clara-blue-soft); color: var(--clara-blue-dark);
                text-transform: uppercase; letter-spacing: 0.04em;
            }}
            .title {{ width: 190px; font-weight: 600; color: var(--clara-ink); }}
            .duration {{ width: 80px; text-align: center; color: var(--clara-muted); font-weight: 500; }}
            .notes {{ font-size: 10.5pt; color: #4b5563; }}
            .media-attachments {{ margin-top: 6px; font-size: 10pt; color: var(--clara-blue); font-weight: 500; }}

            .footer {{
                margin-top: 40px; padding-top: 20px; border-top: 1px solid var(--clara-line);
                font-size: 11px; color: var(--clara-muted);
                display: flex; justify-content: space-between; align-items: center;
            }}
            .footer-brand {{ font-weight: 600; color: var(--clara-blue); }}
            @media print {{
                body {{ padding: 0; background: white; }}
                .toolbar {{ display: none; }}
                .page {{ box-shadow: none; border-radius: 0; max-width: 100%; padding: 15mm; }}
                .brand {{ page-break-after: avoid; }}
                .hero {{ page-break-after: avoid; }}
                .rundown-table {{ page-break-inside: auto; }}
                .rundown-table tr {{ page-break-inside: avoid; page-break-after: auto; }}
                @page {{ size: A4; margin: 10mm; }}
                tr:nth-child(even) td {{ background: #fafbfc !important; -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
                .type-badge, .status-badge, .hero-eyebrow, .presenter-chip,
                .rundown-table thead th {{ -webkit-print-color-adjust: exact; print-color-adjust: exact; }}
            }}
        </style>
        {auto_print_js}
    </head>
    <body>
        <div class="toolbar">
            <button class="btn ghost" onclick="window.close()">Close</button>
            <button class="btn" onclick="window.print()">Print / Save PDF</button>
        </div>
        <div class="page">
            <!-- Brand header -->
            <div class="brand">
                <div class="brand-left">
                    <img src="https://clr.koodh.com/koodh_clara_logo.png" alt="Clara" onerror="this.style.display='none'" />
                    <div class="brand-wordmark">Clara<span class="light">Rundown</span></div>
                </div>
                <div class="brand-date">Generated {now}</div>
            </div>

            <!-- Hero -->
            <div class="hero">
                <span class="hero-eyebrow">{eyebrow_label}</span>
                <h1 class="show-title">{show.get("title", "Untitled Show")}</h1>
                <div class="meta-grid">
                    <div class="meta-cell">
                        <div class="label">Date</div>
                        <div class="value">{date_display or "-"}</div>
                    </div>
                    <div class="meta-cell">
                        <div class="label">Airtime</div>
                        <div class="value">{show.get("start_time","-")} – {show.get("end_time","-")}</div>
                    </div>
                    <div class="meta-cell">
                        <div class="label">Status</div>
                        <div class="value"><span class="status-badge status-{status_key}">{status_label}</span></div>
                    </div>
                </div>

                <div class="presenters">
                    <div class="presenters-label">Presenters</div>
                    <div class="presenters-row">{presenter_chips}</div>
                </div>
            </div>

            <!-- Rundown items -->
            <div class="section-title">Rundown items</div>
            <table class="rundown-table">
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Start</th>
                        <th>Type</th>
                        <th>Title</th>
                        <th>Duration</th>
                        <th>Notes / Script</th>
                    </tr>
                </thead>
                <tbody>
                    {items_html if items_html else '<tr><td colspan="6" style="text-align:center;color:#9ca3af;padding:40px;font-style:italic;">No rundown items</td></tr>'}
                </tbody>
            </table>

            <div class="footer">
                <span>Generated {now}</span>
                <span class="footer-brand">{footer_tag}</span>
            </div>
        </div>
    </body>
    </html>
    '''


# ── Show Members (editorial team) ──

class ShowMembersUpdate(BaseModel):
    member_ids: List[str]


@shows_router.get("/{show_id}/members")
async def get_show_members(
    show_id: str,
    current_user: dict = Depends(get_current_user),
):
    """Get detailed member info for a show."""
    show = await db.shows.find_one({"id": show_id}, {"_id": 0, "members": 1})
    if show is None:
        return []
    member_ids = show.get("members", [])
    if not member_ids:
        return []
    users = await db.users.find(
        {"id": {"$in": member_ids}},
        {"_id": 0, "id": 1, "name": 1, "email": 1, "avatar": 1}
    ).to_list(100)
    for u in users:
        avatar = u.pop("avatar", None)
        u["avatar_url"] = resolve_avatar_url(avatar)
    return users


@shows_router.put("/{show_id}/members")
async def update_show_members(
    show_id: str,
    body: ShowMembersUpdate,
    current_user: dict = Depends(get_current_user),
):
    """Update the editorial members of a show."""
    show = await db.shows.find_one({"id": show_id}, {"_id": 0, "members": 1, "main_site_id": 1}) or {}
    if show.get("main_site_id"):
        # Only colleagues of this site can be added: the answer holds names and addresses.
        rows = await db.main_site_users.find({"main_site_id": show["main_site_id"], "user_id": {"$in": body.member_ids}}, {"_id": 0, "user_id": 1}).to_list(1000)
        known = {r["user_id"] for r in rows} | set(show.get("members") or []) | {current_user["id"]}
        body.member_ids = [i for i in body.member_ids if i in known]
    await db.shows.update_one(
        {"id": show_id},
        {"$set": {"members": body.member_ids, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )
    if not body.member_ids:
        return []
    users = await db.users.find(
        {"id": {"$in": body.member_ids}},
        {"_id": 0, "id": 1, "name": 1, "email": 1, "avatar": 1}
    ).to_list(100)
    for u in users:
        avatar = u.pop("avatar", None)
        u["avatar_url"] = resolve_avatar_url(avatar)
    return users
