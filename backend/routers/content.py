"""Content library routes."""
from fastapi import APIRouter, HTTPException, Depends, status, UploadFile, File, Request
from fastapi.responses import StreamingResponse, HTMLResponse
from pydantic import BaseModel
from typing import Optional, List, Dict
from datetime import datetime, timezone
from pathlib import Path
import uuid
import re
import mimetypes
import io
import base64
import httpx

from database import db, UPLOADS_DIR
from models.content import (
    ContentItemCreate, ContentItemUpdate, ContentItemResponse,
    FeaturedImageResponse, CategoryResponse, ContentApprovalUpdate,
    ContentPinUpdate,
)
from services.auth import get_current_user, require_editor_or_admin, require_admin
from services.helpers import get_content_with_publish_statuses
from services.audit import log_action, get_client_ip
from services import video_preview
from services.s3_storage import upload_file_to_s3, delete_file_from_s3, is_s3_configured
from services.main_site_context import get_main_site_id_from_header, get_effective_role
from services.permissions import get_user_permissions
from services.article_media import syncs_article_media


async def _can_approve_content(request: Request, current_user: dict) -> bool:
    """True when the user is allowed to approve/reject content for the current site.

    Precedence:
      1. Network admins / site admins / news_admin role → always allowed
         (backwards-compat with the previous role-only check).
      2. Otherwise, consult the merged permission map (role + per-user
         custom overrides) and allow when `content_approval.edit` is True.
    """
    effective_role = await get_effective_role(request, current_user)
    if effective_role in ("admin", "news_admin") or current_user.get("is_network_admin"):
        return True
    perms = await get_user_permissions(request, current_user)
    if perms.get("_full_access"):
        return True
    return bool(perms.get("content_approval", {}).get("edit"))

content_router = APIRouter(prefix="/content", tags=["Content Library"])

# Fields that take an article's pin away (a pin belongs to one category).
# None, not False: MongoDB sorts false above a missing field, so an article
# that was once pinned would otherwise stay above never-pinned ones.
UNPIN = {"is_pinned": None, "pinned_at": None}


# ============== AUDIT LOG HELPERS ==============

def get_field_changes(old_data: dict, new_data: dict) -> List[dict]:
    """Compare old and new data and return list of changes.
    
    Full values are stored so we can rollback reliably. Frontend truncates
    long bodies for display only.
    """
    changes = []
    fields_to_track = ['title', 'body', 'excerpt', 'external_url', 'category_id', 'status', 'type']
    
    for field in fields_to_track:
        old_value = old_data.get(field)
        new_value = new_data.get(field)
        
        if new_value is not None and old_value != new_value:
            changes.append({
                "field": field,
                "old_value": old_value,
                "new_value": new_value,
            })
    
    return changes


async def create_content_audit_log(
    content_id: str,
    action: str,
    user_id: str,
    user_name: str,
    changes: List[dict] = None,
    details: str = None,
    ip_address: str = None
):
    """Create an audit log entry for content changes."""
    log_entry = {
        "id": str(uuid.uuid4()),
        "content_id": content_id,
        "action": action,
        "user_id": user_id,
        "user_name": user_name,
        "changes": changes or [],
        "details": details,
        "ip_address": ip_address,
        "timestamp": datetime.now(timezone.utc).isoformat()
    }
    await db.content_audit_logs.insert_one(log_entry)
    # Strip the Mongo-injected `_id` so callers never accidentally serialize
    # a raw ObjectId in API responses.
    log_entry.pop("_id", None)
    return log_entry


# ============== CATEGORIES ==============

@content_router.get("/categories", response_model=List[CategoryResponse])
async def get_categories(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get all categories for the main site or team."""
    # Check for main_site_id header (multisite context)
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"main_site_id": main_site_id}
    else:
        query = {"team_id": current_user.get('team_id')}
    
    categories = await db.categories.find(query, {"_id": 0}).sort("name", 1).to_list(100)
    return categories


class CategoryCreateRequest(BaseModel):
    name: str


@content_router.post("/categories", response_model=CategoryResponse)
async def create_category(
    request: Request,
    payload: CategoryCreateRequest,
    current_user: dict = Depends(get_current_user)
):
    """Create a new category. Slug auto-derived from name; uniqueness scoped per main site."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role not in ['admin', 'news_admin', 'editor']:
        raise HTTPException(status_code=403, detail="Editor or admin access required")
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)

    import re
    name = (payload.name or "").strip()
    if not name:
        raise HTTPException(status_code=400, detail="Category name is required")

    slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    if not slug:
        raise HTTPException(status_code=400, detail="Category name must contain at least one letter or digit")

    # Prevent duplicates per main site (case-insensitive on slug)
    dup_query = {"slug": slug}
    if main_site_id:
        dup_query["main_site_id"] = main_site_id
    else:
        dup_query["team_id"] = current_user.get('team_id')
    existing = await db.categories.find_one(dup_query, {"_id": 0, "id": 1, "name": 1, "slug": 1})
    if existing:
        return existing

    cat_id = str(uuid.uuid4())[:8]
    cat_doc = {
        "id": f"cat_{cat_id}",
        "team_id": current_user.get('team_id'),
        "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
        "name": name,
        "slug": slug,
        "created_at": datetime.now(timezone.utc).isoformat()
    }

    await db.categories.insert_one(cat_doc)
    cat_doc.pop('_id', None)
    return cat_doc


@content_router.delete("/categories/{category_id}")
async def delete_category(
    category_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Delete a category. Content items assigned to it are kept but
    their `category_id` is cleared so they don't reference a ghost."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role not in ['admin', 'news_admin', 'editor']:
        raise HTTPException(status_code=403, detail="Editor or admin access required")
    main_site_id = await get_main_site_id_from_header(request)

    query = {"id": category_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    else:
        query["team_id"] = current_user.get('team_id')
    cat = await db.categories.find_one(query, {"_id": 0})
    if not cat:
        raise HTTPException(status_code=404, detail="Category not found")

    # Unassign from content items in the same scope
    unassign_query = {"category_id": category_id}
    if main_site_id:
        unassign_query["main_site_id"] = main_site_id
    else:
        unassign_query["team_id"] = current_user.get('team_id')
    await db.content_items.update_many(unassign_query, {"$unset": {"category_id": ""}, "$set": UNPIN})

    await db.categories.delete_one({"id": category_id})
    return {"message": "Category deleted", "id": category_id}



# ============== CONTENT ITEMS ==============

from services.avatars import avatar_url_of as user_avatar_url  # noqa: E402


async def _attach_people(items: list):
    """Creator and last editor name + photo for a list of items, in one query."""
    ids = {i.get(k) for i in items for k in ("created_by", "last_edited_by") if i.get(k)}
    if not ids:
        return
    people = {u["id"]: u async for u in db.users.find(
        {"id": {"$in": list(ids)}}, {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1})}
    for item in items:
        creator = people.get(item.get("created_by"))
        if creator:
            item["created_by_name"] = creator.get("name") or item.get("created_by_name") or "Unknown"
            item["created_by_avatar"] = user_avatar_url(creator)
        editor = people.get(item.get("last_edited_by"))
        if editor:
            item["last_edited_by_name"] = editor.get("name") or item.get("last_edited_by_name") or "Unknown"
            item["last_edited_by_avatar"] = user_avatar_url(editor)

async def enrich_content_item(item: dict) -> dict:
    """Add category and creator info to content item."""
    # Add category info
    if item.get("category_id"):
        category = await db.categories.find_one({"id": item["category_id"]}, {"_id": 0})
        if category:
            item["category"] = category
    
    # Add creator name + avatar
    if item.get("created_by"):
        creator = await db.users.find_one({"id": item["created_by"]}, {"_id": 0, "name": 1, "avatar": 1, "avatar_url": 1})
        if creator:
            item["created_by_name"] = creator.get("name", "Unknown")
            item["created_by_avatar"] = user_avatar_url(creator)

    # Add last editor avatar
    if item.get("last_edited_by"):
        editor = await db.users.find_one({"id": item["last_edited_by"]}, {"_id": 0, "name": 1, "avatar": 1, "avatar_url": 1})
        if editor:
            item["last_edited_by_name"] = editor.get("name") or item.get("last_edited_by_name") or "Unknown"
            item["last_edited_by_avatar"] = user_avatar_url(editor)

    return item


@content_router.get("", response_model=List[ContentItemResponse])
async def get_content_items(
    request: Request,
    type: Optional[str] = None,
    status: Optional[str] = None,
    category_id: Optional[str] = None,
    search: Optional[str] = None,
    include_deleted: bool = False,
    current_user: dict = Depends(get_current_user)
):
    """Get all content items for the main site or team."""
    try:
        main_site_id = request.headers.get('X-Main-Site-ID')
        team_id = current_user.get('team_id')
        
        # IMPORTANT: When main_site_id is provided, ONLY filter by that site
        # This ensures content isolation between main sites
        if main_site_id:
            query = {"main_site_id": main_site_id}
        elif team_id:
            # Fallback to team_id only if no main_site_id is provided
            query = {"team_id": team_id}
        else:
            query = {}
        
        if not include_deleted:
            query["deleted_at"] = {"$exists": False}
        
        if type:
            query["type"] = type
        if status:
            query["status"] = status
        if category_id:
            query["category_id"] = category_id
        
        items = await db.content_items.find(query, {"_id": 0}).sort("updated_at", -1).to_list(500)
        
        # Batch-enrich: fetch all publish_statuses and featured images in bulk
        content_ids = [item["id"] for item in items]
        
        all_publishes = await db.content_item_publishes.find(
            {"content_item_id": {"$in": content_ids}},
            {"_id": 0}
        ).to_list(2000)
        
        all_featured_imgs = await db.content_item_featured_images.find(
            {"content_item_id": {"$in": content_ids}},
            {"_id": 0}
        ).to_list(2000)
        
        # Build lookup dicts — resolve both WordPress and Code Studio sites
        wp_site_ids = list(set(
            p.get("wordpress_site_id") for p in all_publishes if p.get("wordpress_site_id")
        ))
        site_names = {}
        if wp_site_ids:
            wp_site_docs = await db.wordpress_sites.find(
                {"id": {"$in": wp_site_ids}}, {"_id": 0, "id": 1, "name": 1}
            ).to_list(100)
            site_names = {s["id"]: s["name"] for s in wp_site_docs}

        fi_lookup = {}
        for fi in all_featured_imgs:
            key = (fi["content_item_id"], fi.get("wordpress_site_id"))
            fi_lookup[key] = fi

        pub_lookup = {}
        for p in all_publishes:
            cid = p["content_item_id"]
            wp_sid = p.get("wordpress_site_id")
            # Prefer stored wordpress_site_name (filled in by CS publish endpoint), fall back to lookup
            p["wordpress_site_name"] = p.get("wordpress_site_name") or site_names.get(wp_sid, "Unknown")
            fi = fi_lookup.get((cid, wp_sid))
            if fi:
                fi["wordpress_site_name"] = p["wordpress_site_name"]
            p["featured_image"] = fi
            pub_lookup.setdefault(cid, []).append(p)
        
        # Pre-fetch published liveblog entry counts in one aggregation so
        # the Content Library can show a LIVE / ENDED badge per article.
        liveblog_ids = [i["id"] for i in items if i.get("is_liveblog") or i.get("liveblog_ended_at")]
        lb_counts: dict[str, int] = {}
        if liveblog_ids:
            pipeline = [
                {"$match": {"content_id": {"$in": liveblog_ids}, "published": True}},
                {"$group": {"_id": "$content_id", "n": {"$sum": 1}}},
            ]
            async for row in db.liveblog_entries.aggregate(pipeline):
                lb_counts[row["_id"]] = row["n"]

        for item in items:
            item["publish_statuses"] = pub_lookup.get(item["id"], [])
            # Flag articles whose inline body images miss credit info so the
            # Content Library can render a warning icon next to them.
            item["missing_image_attributions"] = _content_has_missing_image_attribution(item)
            item["liveblog_entry_count"] = lb_counts.get(item["id"], 0)
        await _attach_people(items)

        return items
        
    except Exception:
        import traceback
        traceback.print_exc()
        return []


@content_router.post("", response_model=ContentItemResponse, status_code=status.HTTP_201_CREATED)
@syncs_article_media
async def create_content_item(
    content_data: ContentItemCreate,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Create a new content item."""
    content_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    content_doc = {
        "id": content_id,
        "title": content_data.title,
        "type": content_data.type,
        "body": content_data.body or "",
        "excerpt": content_data.excerpt or "",
        "external_url": content_data.external_url or "",
        "category_id": content_data.category_id,
        "status": content_data.status,
        "team_id": current_user.get('team_id', ''),
        "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
        "created_by": current_user['id'],
        "created_at": now,
        "updated_at": now
    }
    
    await db.content_items.insert_one(content_doc)
    content_doc.pop('_id', None)
    
    # Log content creation
    await log_action(
        action=f"Created Content: {content_data.title}",
        category="content",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="content_item",
        target_id=content_id,
        target_name=content_data.title,
        details={
            "type": content_data.type,
            "status": content_data.status
        }
    )
    
    # Enrich with category and creator info
    content_doc = await enrich_content_item(content_doc)
    content_doc["publish_statuses"] = []
    return content_doc


@content_router.get("/{content_id}", response_model=ContentItemResponse)
async def get_content_item(
    content_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get a single content item."""
    main_site_id = await get_main_site_id_from_header(request)
    content = await get_content_with_publish_statuses(
        content_id, 
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id
    )
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    return content


@content_router.put("/{content_id}", response_model=ContentItemResponse)
@syncs_article_media
async def update_content_item(
    content_id: str,
    content_data: ContentItemUpdate,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Update a content item."""
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    # Track changes before update
    update_dict = {k: v for k, v in content_data.model_dump().items() if v is not None}
    changes = get_field_changes(content, update_dict)
    
    update_dict["updated_at"] = datetime.now(timezone.utc).isoformat()

    # A pin belongs to one category: moving the article drops it.
    if "category_id" in update_dict and update_dict["category_id"] != content.get("category_id"):
        update_dict.update(UNPIN)

    # When the editor re-enables the liveblog flag, reset the activity
    # timestamp so the 12h-archive heuristic doesn't immediately flip it
    # off again based on stale data from a previous session. Also clear
    # the archive marker so the LIVE badge returns.
    if (
        content_data.is_liveblog is True
        and not content.get("is_liveblog")
    ):
        update_dict["liveblog_last_activity_at"] = update_dict["updated_at"]
        update_dict["liveblog_ended_at"] = None
    # Track who made the last edit (only when actual content fields change, not e.g. automatic status flips)
    if changes:
        update_dict["last_edited_by"] = current_user['id']
        update_dict["last_edited_by_name"] = current_user.get('name') or current_user.get('email') or 'Unknown'
        update_dict["last_edited_at"] = update_dict["updated_at"]
    
    # If status is changing to "ready", reset approval status to pending
    if update_dict.get('status') == 'ready' and content.get('status') != 'ready':
        update_dict["approval_status"] = "pending"
        update_dict["approved_by"] = None
        update_dict["approved_at"] = None
        update_dict["approval_notes"] = None

        # Send approval request notification to approvers
        import asyncio
        from services.email_service import send_approval_request_notification
        site_name = ""
        if main_site_id:
            ms = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "name": 1})
            site_name = ms.get("name", "") if ms else ""
        from services.inbox import approver_ids, notify_later
        notify_later(await approver_ids(main_site_id), "approval", f"Waiting for approval: {content.get('title', 'Untitled')}",
                     f"{current_user.get('name', 'Someone')} asked you to review this article.",
                     link=f"/content/{content_id}", main_site_id=main_site_id, actor=current_user)
        asyncio.create_task(
            send_approval_request_notification(
                content_title=content.get("title", "Untitled"),
                requester_name=current_user.get("name", "Unknown"),
                main_site_id=main_site_id or "",
                site_name=site_name,
            )
        )
    
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": update_dict}
    )
    
    # Create audit log if there were changes
    if changes:
        ip_address = request.client.host if request.client else None
        await create_content_audit_log(
            content_id=content_id,
            action="updated",
            user_id=current_user['id'],
            user_name=current_user.get('name', 'Unknown'),
            changes=changes,
            ip_address=ip_address
        )
        # Also log to main activity logs
        await log_action(
            action=f"Updated Content: {content.get('title', 'Unknown')}",
            category="content",
            user_id=current_user['id'],
            user_name=current_user.get('name'),
            user_email=current_user.get('email'),
            team_id=current_user.get('team_id'),
            main_site_id=main_site_id,
            ip_address=get_client_ip(request),
            target_type="content_item",
            target_id=content_id,
            target_name=content.get('title'),
            details={"changes": changes}
        )
    
    return await get_content_with_publish_statuses(content_id, current_user.get('team_id'))


# ============== PIN PER CATEGORY ==============


async def _manages_article_site(content: dict, current_user: dict) -> bool:
    from services.site_scope import can_open_site, is_network_admin
    site_id = content.get("main_site_id")
    if not site_id:  # legacy article without a site
        return is_network_admin(current_user)
    return await can_open_site(current_user, site_id, need_admin=True)


@content_router.put("/{content_id}/pin", response_model=ContentItemResponse)
async def pin_content_item(
    content_id: str,
    pin_data: ContentPinUpdate,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Pin an article at the top of its category, or unpin it.

    One article per category is pinned: pinning this one unpins the one that
    was pinned before. The public News API lists the pinned article first.
    """
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id, "deleted_at": {"$in": [None, ""]}}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    content = await db.content_items.find_one(query, {"_id": 0})
    # Without a site header the role check looked at the account-wide role and
    # the team is shared by every customer: then only who manages the
    # article's own site may pin it.
    if content and not main_site_id and not await _manages_article_site(content, current_user):
        content = None
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")

    now = datetime.now(timezone.utc).isoformat()
    if pin_data.pinned:
        if not content.get("category_id"):
            raise HTTPException(status_code=400, detail="Choose a category first: an article is pinned at the top of its category.")
        scope = {"category_id": content["category_id"], "is_pinned": True, "id": {"$ne": content_id}}
        if content.get("main_site_id"):
            scope["main_site_id"] = content["main_site_id"]
        await db.content_items.update_many(scope, {"$set": UNPIN})
        await db.content_items.update_one({"id": content_id}, {"$set": {"is_pinned": True, "pinned_at": now}})
    else:
        await db.content_items.update_one({"id": content_id}, {"$set": UNPIN})

    if bool(content.get("is_pinned")) != pin_data.pinned:
        await log_action(
            action=f"{'Pinned' if pin_data.pinned else 'Unpinned'} Content: {content.get('title', 'Unknown')}",
            category="content",
            user_id=current_user['id'],
            user_name=current_user.get('name'),
            user_email=current_user.get('email'),
            team_id=current_user.get('team_id'),
            main_site_id=main_site_id,
            ip_address=get_client_ip(request),
            target_type="content_item",
            target_id=content_id,
            target_name=content.get('title'),
            details={"pinned": pin_data.pinned, "category_id": content.get("category_id")},
        )

    return await get_content_with_publish_statuses(content_id, current_user.get('team_id'))


# ============== ADMIN APPROVAL ==============

@content_router.put("/{content_id}/approval", response_model=ContentItemResponse)
async def update_content_approval(
    content_id: str,
    approval_data: ContentApprovalUpdate,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Admin/News Admin: Approve or reject content for WordPress publishing.
    
    Checks both global role AND site-specific role for approval permission.
    """
    from services.email_service import send_content_approval_notification
    import os
    
    # Check approval permission using effective role + custom per-user overrides
    if not await _can_approve_content(request, current_user):
        raise HTTPException(status_code=403, detail="Content approval access required")
    
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    update_doc = {
        "approval_status": approval_data.approval_status,
        "approval_notes": approval_data.approval_notes,
        "updated_at": now
    }
    
    if approval_data.approval_status == "approved":
        update_doc["approved_by"] = current_user['id']
        update_doc["approved_at"] = now
    elif approval_data.approval_status == "rejected":
        update_doc["approved_by"] = current_user['id']
        update_doc["approved_at"] = now
    else:  # pending
        update_doc["approved_by"] = None
        update_doc["approved_at"] = None
    
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": update_doc}
    )
    
    # Create audit log
    ip_address = request.client.host if request.client else None
    await create_content_audit_log(
        content_id=content_id,
        action=f"approval_{approval_data.approval_status}",
        user_id=current_user['id'],
        user_name=current_user.get('name', 'Unknown'),
        details=approval_data.approval_notes or f"Content {approval_data.approval_status}",
        ip_address=ip_address
    )
    # Also log to main activity logs
    await log_action(
        action=f"Content {approval_data.approval_status}: {content.get('title', 'Unknown')}",
        category="content",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="content_item",
        target_id=content_id,
        target_name=content.get('title'),
        details={"approval_status": approval_data.approval_status, "notes": approval_data.approval_notes}
    )
    
    # Send email notification to content creator (if approved or rejected)
    if approval_data.approval_status in ['approved', 'rejected']:
        from services.inbox import notify_later
        verdict = "approved" if approval_data.approval_status == "approved" else "sent back"
        notify_later([content.get("created_by")], "approval", f"“{content.get('title', 'Untitled')}” was {verdict}",
                     approval_data.approval_notes or "", link=f"/content/{content_id}",
                     main_site_id=content.get("main_site_id") or main_site_id, actor=current_user,
                     severity="success" if approval_data.approval_status == "approved" else "warning")
        creator = await db.users.find_one({"id": content.get("created_by")})
        if creator and creator.get("email"):
            base_url = os.environ.get('REACT_APP_BACKEND_URL', '')
            content_url = f"{base_url}/content/{content_id}" if base_url else None
            
            # Send notification in background (don't block the response)
            import asyncio
            asyncio.create_task(
                send_content_approval_notification(
                    to_email=creator["email"],
                    to_name=creator.get("name", "Gebruiker"),
                    content_title=content.get("title", "Untitled"),
                    approval_status=approval_data.approval_status,
                    approval_notes=approval_data.approval_notes,
                    approver_name=current_user.get("name"),
                    content_url=content_url
                )
            )
    
    return await get_content_with_publish_statuses(content_id, current_user.get('team_id'))


@content_router.get("/admin/pending-approval")
async def get_pending_approval_content(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Admin/News Admin or users with content_approval.edit permission: Get all content pending approval."""
    # Check approval permission using effective role + custom per-user overrides
    if not await _can_approve_content(request, current_user):
        raise HTTPException(status_code=403, detail="Content approval access required")
    
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    team_id = current_user.get('team_id')
    is_network_admin = current_user.get('is_network_admin', False)
    
    # Build base query with multisite support
    if main_site_id:
        if team_id:
            scope_filter = {"$or": [
                {"main_site_id": main_site_id},
                {"team_id": team_id}
            ]}
        else:
            scope_filter = {"main_site_id": main_site_id}
    elif team_id:
        scope_filter = {"team_id": team_id}
    elif is_network_admin:
        # Network admin without team - show all pending content
        scope_filter = {}
    else:
        return []
    
    # Build the full query - use $and to combine filters properly
    query = {
        "$and": [
            scope_filter if scope_filter else {},
            {"status": "ready"},
            {"$or": [
                {"approval_status": {"$exists": False}},
                {"approval_status": "pending"}
            ]}
        ]
    }
    
    # Remove empty filter from $and if scope_filter is empty
    if not scope_filter:
        query = {
            "status": "ready",
            "$or": [
                {"approval_status": {"$exists": False}},
                {"approval_status": "pending"}
            ]
        }
    
    items = await db.content_items.find(query, {"_id": 0}).sort("updated_at", -1).to_list(500)
    
    result = []
    for item in items:
        item = await enrich_content_item(item)
        result.append(item)
    
    return result


@content_router.delete("/{content_id}")
@syncs_article_media
async def delete_content_item(
    content_id: str,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Soft delete a content item and remove from WordPress."""
    import httpx
    import base64
    
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    # Soft delete FIRST so the UI is never blocked by a slow or unreachable
    # WordPress host. WP cleanup runs after and is best-effort.
    now = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": {
            "deleted_at": now,
            "deleted_by": current_user['id'],
            "updated_at": now
        }}
    )

    # Get all WordPress publish records
    publish_records = await db.content_item_publishes.find(
        {"content_item_id": content_id}
    ).to_list(100)

    wp_deletion_results = []

    # Delete from WordPress for each published site — best-effort. A short
    # timeout keeps the request snappy even if a remote WP site is dead.
    async with httpx.AsyncClient(timeout=6.0) as client:
        for record in publish_records:
            if record.get('wp_post_id'):
                site = await db.wordpress_sites.find_one({"id": record['wordpress_site_id']})
                if site and site.get('is_active'):
                    try:
                        # WordPress app_password is encrypted at rest (Zero Trust).
                        # Decrypt it just-in-time to build the auth header.
                        from services.security.encryption import decrypt as dec_field
                        pw = dec_field(site.get('app_password')) or ''
                        credentials = f"{site['username']}:{pw}"
                        auth_header = base64.b64encode(credentials.encode()).decode()
                        headers = {"Authorization": f"Basic {auth_header}"}

                        # Delete (trash) the WordPress post
                        endpoint = f"{site['wp_base_url']}/wp-json/wp/v2/{record.get('wp_post_type', 'post')}s/{record['wp_post_id']}"
                        response = await client.delete(endpoint, headers=headers)

                        wp_deletion_results.append({
                            "site": site['name'],
                            "success": response.status_code in [200, 201],
                            "wp_post_id": record['wp_post_id']
                        })
                    except Exception as e:
                        wp_deletion_results.append({
                            "site": site.get('name', 'Unknown'),
                            "success": False,
                            "error": str(e)
                        })
    
    # Log the deletion
    ip_address = request.client.host if request.client else None
    await create_content_audit_log(
        content_id=content_id,
        action="deleted",
        user_id=current_user['id'],
        user_name=current_user.get('name', 'Unknown'),
        details=f"Deleted content: {content.get('title', 'Unknown')}. WordPress deletions: {len([r for r in wp_deletion_results if r.get('success')])} successful",
        ip_address=ip_address
    )
    # Also log to main activity logs
    await log_action(
        action=f"Deleted Content: {content.get('title', 'Unknown')}",
        category="content",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="content_item",
        target_id=content_id,
        target_name=content.get('title'),
        details={"wp_deletions": len([r for r in wp_deletion_results if r.get('success')])}
    )
    
    return {
        "message": "Content deleted",
        "wordpress_deletions": wp_deletion_results
    }


@content_router.post("/{content_id}/restore")
@syncs_article_media
async def restore_content_item(
    content_id: str,
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Admin: Restore a soft-deleted content item, with main_site_id isolation."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": content_id, "main_site_id": main_site_id, "deleted_at": {"$exists": True}}
    else:
        query = {"id": content_id, "team_id": current_user.get('team_id'), "deleted_at": {"$exists": True}}
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Deleted content item not found")
    
    now = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one(
        {"id": content_id},
        {
            "$unset": {"deleted_at": "", "deleted_by": ""},
            "$set": {"updated_at": now}
        }
    )
    
    # Log the restoration
    ip_address = request.client.host if request.client else None
    await create_content_audit_log(
        content_id=content_id,
        action="restored",
        user_id=current_user['id'],
        user_name=current_user.get('name', 'Unknown'),
        details=f"Restored content: {content.get('title', 'Unknown')}",
        ip_address=ip_address
    )
    # Also log to main activity logs
    await log_action(
        action=f"Restored Content: {content.get('title', 'Unknown')}",
        category="content",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="content_item",
        target_id=content_id,
        target_name=content.get('title')
    )
    
    return await get_content_with_publish_statuses(content_id, current_user.get('team_id'))


@content_router.get("/admin/deleted")
async def get_deleted_content(
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Admin: Get all soft-deleted content items, filtered by main_site_id."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"main_site_id": main_site_id, "deleted_at": {"$exists": True}}
    else:
        query = {"team_id": current_user.get('team_id'), "deleted_at": {"$exists": True}}
    
    items = await db.content_items.find(
        query,
        {"_id": 0}
    ).sort("deleted_at", -1).to_list(500)
    
    result = []
    for item in items:
        item = await enrich_content_item(item)
        # Add deleted_by_name
        if item.get("deleted_by"):
            deleter = await db.users.find_one({"id": item["deleted_by"]}, {"_id": 0, "name": 1})
            if deleter:
                item["deleted_by_name"] = deleter.get("name", "Unknown")
        result.append(item)
    
    return result


@content_router.delete("/{content_id}/permanent")
@syncs_article_media
async def permanent_delete_content_item(
    content_id: str,
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Admin: Permanently delete a soft-deleted content item, with main_site_id isolation."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": content_id, "main_site_id": main_site_id, "deleted_at": {"$exists": True}}
    else:
        query = {"id": content_id, "team_id": current_user.get('team_id'), "deleted_at": {"$exists": True}}
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Deleted content item not found")
    
    # Delete associated data
    await db.content_item_publishes.delete_many({"content_item_id": content_id})
    await db.content_item_featured_images.delete_many({"content_item_id": content_id})
    await db.content_audit_logs.delete_many({"content_id": content_id})
    
    # Delete any uploaded files
    featured_image = content.get("featured_image")
    if featured_image:
        file_path = UPLOADS_DIR / featured_image.get("file_storage_key", "")
        if file_path.exists():
            file_path.unlink()
    
    # Delete site-specific featured images
    site_images = await db.content_item_featured_images.find(
        {"content_item_id": content_id}
    ).to_list(100)
    for img in site_images:
        img_path = UPLOADS_DIR / img.get("file_storage_key", "")
        if img_path.exists():
            img_path.unlink()
    
    # Finally, delete the content item
    await db.content_items.delete_one({"id": content_id})
    
    return {"message": "Content permanently deleted"}


# ============== CONTENT AUDIT LOGS ==============

@content_router.get("/{content_id}/audit-logs")
async def get_content_audit_logs(
    content_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get audit logs for a specific content item."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    logs = await db.content_audit_logs.find(
        {"content_id": content_id},
        {"_id": 0}
    ).sort("timestamp", -1).to_list(500)
    
    return logs


@content_router.post("/{content_id}/rollback/{log_id}", response_model=ContentItemResponse)
@syncs_article_media
async def rollback_content_item(
    content_id: str,
    log_id: str,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Rollback a content item to the state BEFORE a specific audit log entry.
    
    Applies each change's `old_value` to the corresponding field on the item,
    then records a new audit log entry documenting the rollback.
    """
    main_site_id = await get_main_site_id_from_header(request)
    
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    log = await db.content_audit_logs.find_one(
        {"id": log_id, "content_id": content_id},
        {"_id": 0}
    )
    if not log:
        raise HTTPException(status_code=404, detail="Audit log entry not found")
    
    if log.get("action") != "updated" or not log.get("changes"):
        raise HTTPException(status_code=400, detail="This history entry has no field changes to rollback")
    
    # Build rollback update: restore old_value for each tracked change
    rollback_update = {}
    rollback_changes = []
    allowed_fields = {'title', 'body', 'excerpt', 'external_url', 'category_id', 'status', 'type'}
    for change in log.get("changes", []):
        field = change.get("field")
        if field not in allowed_fields:
            continue
        target_value = change.get("old_value")
        current_value = content.get(field)
        if current_value != target_value:
            rollback_update[field] = target_value
            rollback_changes.append({
                "field": field,
                "old_value": current_value,
                "new_value": target_value,
            })
    
    if not rollback_update:
        raise HTTPException(status_code=400, detail="Nothing to rollback — values already match")
    
    now = datetime.now(timezone.utc).isoformat()
    if "category_id" in rollback_update:
        rollback_update.update(UNPIN)
    rollback_update["updated_at"] = now
    rollback_update["last_edited_by"] = current_user['id']
    rollback_update["last_edited_by_name"] = current_user.get('name') or current_user.get('email') or 'Unknown'
    rollback_update["last_edited_at"] = now
    
    # If status is being rolled back to 'ready', reset approval to pending
    if rollback_update.get('status') == 'ready' and content.get('status') != 'ready':
        rollback_update["approval_status"] = "pending"
        rollback_update["approved_by"] = None
        rollback_update["approved_at"] = None
        rollback_update["approval_notes"] = None
    
    await db.content_items.update_one({"id": content_id}, {"$set": rollback_update})
    
    ip_address = request.client.host if request.client else None
    await create_content_audit_log(
        content_id=content_id,
        action="updated",
        user_id=current_user['id'],
        user_name=current_user.get('name', 'Unknown'),
        changes=rollback_changes,
        details=f"Rolled back to state before log {log_id[:8]} ({log.get('timestamp', '')})",
        ip_address=ip_address,
    )
    
    await log_action(
        action=f"Rolled back Content: {content.get('title', 'Unknown')}",
        category="content",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="content_item",
        target_id=content_id,
        target_name=content.get('title'),
        details={"rollback_log_id": log_id, "changes": rollback_changes},
    )
    
    return await get_content_with_publish_statuses(content_id, current_user.get('team_id'))


@content_router.get("/{content_id}/audit-logs/export-pdf")
async def export_content_audit_logs_pdf(
    content_id: str,
    request: Request,
    current_user: dict = Depends(require_admin)
):
    """Export audit logs for a content item as PDF."""
    from reportlab.lib.pagesizes import A4
    from reportlab.lib import colors
    from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
    from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
    from reportlab.lib.units import inch
    
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    logs = await db.content_audit_logs.find(
        {"content_id": content_id},
        {"_id": 0}
    ).sort("timestamp", -1).to_list(500)
    
    # Create PDF in memory
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, topMargin=0.5*inch, bottomMargin=0.5*inch)
    
    styles = getSampleStyleSheet()
    title_style = ParagraphStyle(
        'CustomTitle',
        parent=styles['Heading1'],
        fontSize=18,
        spaceAfter=20
    )
    subtitle_style = ParagraphStyle(
        'CustomSubtitle',
        parent=styles['Normal'],
        fontSize=10,
        textColor=colors.grey,
        spaceAfter=20
    )
    
    elements = []
    
    # Title
    elements.append(Paragraph(f"Audit Log: {content.get('title', 'Unknown')[:60]}", title_style))
    elements.append(Paragraph(
        f"Generated on {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')} • {len(logs)} entries",
        subtitle_style
    ))
    
    if not logs:
        elements.append(Paragraph("No audit log entries found.", styles['Normal']))
    else:
        for log in logs:
            # Log header
            timestamp = log.get('timestamp', '')[:19].replace('T', ' ')
            action = log.get('action', 'unknown').upper()
            user_name = log.get('user_name', 'Unknown')
            ip = log.get('ip_address', 'N/A')
            
            header_text = f"<b>{timestamp}</b> - {action} by <b>{user_name}</b> (IP: {ip})"
            elements.append(Paragraph(header_text, styles['Normal']))
            
            # Changes table
            changes = log.get('changes', [])
            if changes:
                table_data = [['Field', 'Old Value', 'New Value']]
                for change in changes:
                    field = change.get('field', '')
                    old_val = str(change.get('old_value', ''))[:50] or '(empty)'
                    new_val = str(change.get('new_value', ''))[:50] or '(empty)'
                    table_data.append([field, old_val, new_val])
                
                table = Table(table_data, colWidths=[1.2*inch, 2.5*inch, 2.5*inch])
                table.setStyle(TableStyle([
                    ('BACKGROUND', (0, 0), (-1, 0), colors.HexColor('#27272a')),
                    ('TEXTCOLOR', (0, 0), (-1, 0), colors.white),
                    ('ALIGN', (0, 0), (-1, -1), 'LEFT'),
                    ('FONTSIZE', (0, 0), (-1, -1), 8),
                    ('BOTTOMPADDING', (0, 0), (-1, 0), 8),
                    ('TOPPADDING', (0, 0), (-1, 0), 8),
                    ('GRID', (0, 0), (-1, -1), 0.5, colors.grey),
                    ('VALIGN', (0, 0), (-1, -1), 'TOP'),
                ]))
                elements.append(Spacer(1, 5))
                elements.append(table)
            
            # Details if present
            if log.get('details'):
                elements.append(Paragraph(f"<i>Details: {log['details']}</i>", styles['Normal']))
            
            elements.append(Spacer(1, 15))
    
    doc.build(elements)
    buffer.seek(0)
    
    filename = f"audit_log_{content_id[:8]}_{datetime.now().strftime('%Y%m%d')}.pdf"
    
    return StreamingResponse(
        buffer,
        media_type="application/pdf",
        headers={"Content-Disposition": f"attachment; filename={filename}"}
    )


# ============== CONTENT FEATURED IMAGE (Not site-specific) ==============

@content_router.post("/{content_id}/featured-image")
@syncs_article_media
async def upload_content_featured_image(
    content_id: str,
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Upload a featured image for the content item to S3."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    allowed_types = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/apng', 'image/heic', 'image/heif']
    content_type = file.content_type or mimetypes.guess_type(file.filename)[0]
    if content_type not in allowed_types:
        raise HTTPException(status_code=400, detail=f"Invalid file type. Allowed: {', '.join(allowed_types)}")
    
    # Delete old featured image if exists
    old_image = content.get("featured_image")
    if old_image:
        old_key = old_image.get("file_storage_key", "")
        if old_key.startswith("content/") and is_s3_configured():
            try:
                await delete_file_from_s3(old_key)
            except Exception:
                pass
        else:
            old_file = UPLOADS_DIR / old_key
            if old_file.exists():
                old_file.unlink()
    
    # Read file content
    file_content = await file.read()
    file_size = len(file_content)
    
    # Save to S3 or local
    file_ext = Path(file.filename).suffix or '.jpg'
    # Build a scoping segment for the S3 key. We MUST avoid a literal "None"
    # in the path — when System/Network admins upload (team_id is None) the
    # old code produced `content/None/…` which our resolver later rejects as
    # corrupt, making the image invisible.
    scope_segment = (
        main_site_id
        or current_user.get('team_id')
        or content.get('main_site_id')
        or content.get('team_id')
        or 'shared'
    )
    storage_key = f"content/{scope_segment}/{content_id}_{uuid.uuid4().hex[:8]}{file_ext}"
    s3_url = None
    
    if is_s3_configured():
        try:
            result = await upload_file_to_s3(file_content, storage_key, content_type, main_site_id=main_site_id)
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
    
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": {"featured_image": image_data, "updated_at": now}}
    )
    
    return {"success": True, "featured_image": image_data}


# ============== ANIMATED FEATURED IMAGE ==============
# A countdown over the photo or a small HTML/CSS scene. (Animated GIF / WebP /
# APNG files are simply uploaded as the featured image.)

class ImageAnimationRender(BaseModel):
    animation: Optional[dict] = None
    image_url: Optional[str] = None
    video_url: Optional[str] = None


@content_router.post("/image-animation/render")
async def render_image_animation(data: ImageAnimationRender, current_user: dict = Depends(get_current_user)):
    """Preview page for the builder (not stored). Shown in a sandboxed frame."""
    from services.image_animation import AnimationError, render, validate
    try:
        anim = validate(data.animation) if data.animation else None
    except AnimationError as e:
        raise HTTPException(status_code=400, detail=str(e))
    url = data.image_url if data.image_url and re.match(r"^https?://", data.image_url) else None
    vid = data.video_url if data.video_url and re.match(r"^https://", data.video_url) else None
    page, _ = render(anim, url, video_url=vid)
    return {"html": page, "animation": anim}


@content_router.put("/{content_id}/image-animation")
async def save_image_animation(
    content_id: str,
    request: Request,
    data: dict,
    current_user: dict = Depends(require_editor_or_admin),
):
    from services.image_animation import AnimationError, validate
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    content = await db.content_items.find_one(query, {"_id": 0, "id": 1})
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    try:
        anim = validate(data)
    except AnimationError as e:
        raise HTTPException(status_code=400, detail=str(e))
    now = datetime.now(timezone.utc).isoformat()
    anim["updated_at"] = now
    anim["updated_by"] = current_user["id"]
    await db.content_items.update_one({"id": content_id}, {"$set": {"image_animation": anim, "updated_at": now}})
    return {"image_animation": anim}


VIDEO_TYPES = {"video/mp4": ".mp4", "video/webm": ".webm", "video/quicktime": ".mov"}
MAX_FEATURED_VIDEO = 60 * 1024 * 1024


@content_router.post("/{content_id}/featured-video")
async def upload_featured_video(
    content_id: str,
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(require_editor_or_admin),
):
    """A looping, silent video (MP4 / WebM) shown in place of the featured photo.
    The photo stays: it is the poster and what sites without video show."""
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    content = await db.content_items.find_one(query, {"_id": 0, "id": 1, "featured_video": 1, "main_site_id": 1, "team_id": 1})
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    ctype = file.content_type or mimetypes.guess_type(file.filename or "")[0]
    if ctype not in VIDEO_TYPES:
        raise HTTPException(status_code=400, detail="Upload an MP4 or WebM video.")
    data = await file.read(MAX_FEATURED_VIDEO + 1)
    if len(data) > MAX_FEATURED_VIDEO:
        raise HTTPException(status_code=413, detail="Keep the video under 60 MB (a short loop is best).")
    head = data[:16]
    if not (head[4:8] == b"ftyp" or head[:4] == b"\x1a\x45\xdf\xa3"):
        raise HTTPException(status_code=400, detail="That file isn't a playable MP4 or WebM video.")
    if not is_s3_configured():
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    scope = main_site_id or content.get("main_site_id") or current_user.get('team_id') or content.get('team_id') or 'shared'
    key = f"content/{scope}/{content_id}_video_{uuid.uuid4().hex[:8]}{VIDEO_TYPES[ctype]}"
    result = await upload_file_to_s3(data, key, ctype, main_site_id=main_site_id)
    old = content.get("featured_video") or {}
    for old_key in filter(None, (old.get("file_storage_key"), old.get("still_storage_key"))):
        try:
            await delete_file_from_s3(old_key)
        except Exception:
            pass
    video = {"url": result["url"], "file_storage_key": key, "file_name": file.filename, "mime_type": ctype, "size": len(data)}
    await db.content_items.update_one({"id": content_id}, {"$set": {"featured_video": video,
                                                                    "updated_at": datetime.now(timezone.utc).isoformat()}})
    video_preview.schedule(content_id, video)
    return {"featured_video": video}


@content_router.delete("/{content_id}/featured-video")
async def delete_featured_video(content_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    content = await db.content_items.find_one(query, {"_id": 0, "id": 1, "featured_video": 1})
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    video = content.get("featured_video") or {}
    for key in filter(None, (video.get("file_storage_key"), video.get("still_storage_key"))):
        try:
            await delete_file_from_s3(key)
        except Exception:
            pass
    await db.content_items.update_one({"id": content_id}, {"$unset": {"featured_video": ""}})
    return {"featured_video": None}


@content_router.delete("/{content_id}/image-animation")
async def delete_image_animation(content_id: str, request: Request, current_user: dict = Depends(require_editor_or_admin)):
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    res = await db.content_items.update_one(query, {"$unset": {"image_animation": ""},
                                                    "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}})
    if not res.matched_count:
        raise HTTPException(status_code=404, detail="Content item not found")
    return {"image_animation": None}


class FeaturedImageAttributionUpdate(BaseModel):
    photo_credit: Optional[str] = None
    photo_copyright: Optional[str] = None
    photo_source_url: Optional[str] = None
    photo_photographer: Optional[str] = None
    photo_license: Optional[str] = None


@content_router.put("/{content_id}/featured-image/attribution")
async def update_featured_image_attribution(
    content_id: str,
    data: FeaturedImageAttributionUpdate,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Update copyright/credit metadata on a content item's featured image."""
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        query["team_id"] = current_user.get("team_id")

    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")

    # The article must have *some* image — uploaded featured, imported from WP,
    # or external syndication URL. We allow attribution even when there's no
    # `featured_image` dict yet (typical for imported items).
    if not _get_featured_image_url(content):
        raise HTTPException(status_code=400, detail="Upload a featured image first.")

    now = datetime.now(timezone.utc).isoformat()
    set_fields: dict = {"updated_at": now}

    fi_existing = content.get("featured_image")
    if isinstance(fi_existing, dict) and (fi_existing.get("s3_url") or fi_existing.get("file_storage_key") or fi_existing.get("url")):
        fi = dict(fi_existing)
        fi["photo_credit"] = data.photo_credit
        fi["photo_copyright"] = data.photo_copyright
        fi["photo_source_url"] = data.photo_source_url
        fi["photo_photographer"] = data.photo_photographer
        fi["photo_license"] = data.photo_license
        set_fields["featured_image"] = fi
    else:
        # Imported / external image: store credits at the content_item level
        # so `_get_featured_credit_fields` picks them up via fallback.
        set_fields["photo_credit"] = data.photo_credit
        set_fields["photo_copyright"] = data.photo_copyright
        set_fields["photo_source_url"] = data.photo_source_url
        set_fields["photo_photographer"] = data.photo_photographer
        set_fields["photo_license"] = data.photo_license

    await db.content_items.update_one({"id": content_id}, {"$set": set_fields})
    return {"success": True}


def _normalize_attribution(value) -> dict:
    """Normalize an attribution entry to the structured shape:
        { credit, photographer, license, source_url }

    Accepts both legacy strings (treated as ``credit``) and dicts.
    Returns an empty dict if the entry is unusable.
    """
    if not value:
        return {}
    if isinstance(value, str):
        clean = value.strip()
        return {"credit": clean} if clean else {}
    if isinstance(value, dict):
        return {
            "credit": (value.get("credit") or "").strip() or None,
            "photographer": (value.get("photographer") or "").strip() or None,
            "license": (value.get("license") or "").strip() or None,
            "source_url": (value.get("source_url") or "").strip() or None,
        }
    return {}


def _attribution_is_filled(entry) -> bool:
    """Attribution counts as 'filled' when at least the ``credit`` (source)
    field is present. Other fields (photographer, license, URL) are optional.
    """
    norm = _normalize_attribution(entry)
    return bool((norm.get("credit") or "").strip())


def _get_featured_image_url(item: dict) -> str:
    """Return the best available featured image URL for a content item.

    Order: uploaded ``featured_image.s3_url`` → ``featured_image.url`` →
    ``imported_image_url`` (WordPress import) → ``external_featured_image``
    (legacy syndication) → ``featured_image_url`` → ``image_url`` →
    ``cover_image_url``. Returns ``""`` if none are set.
    """
    fi = item.get("featured_image") or {}
    if isinstance(fi, dict):
        for k in ("s3_url", "url"):
            v = (fi.get(k) or "").strip()
            if v and "/None/" not in v and "/None_" not in v:
                return v
    for k in ("imported_image_url", "external_featured_image",
              "featured_image_url", "image_url", "cover_image_url"):
        v = (item.get(k) or "").strip()
        if v and "/None/" not in v and "/None_" not in v:
            return v
    return ""


def _get_featured_credit_fields(item: dict) -> dict:
    """Return the {credit, copyright, photographer, license, source_url}
    bundle for an article's featured image. Looks at ``featured_image.*``
    first, falls back to top-level ``photo_*`` fields (used for imported
    items that don't have a ``featured_image`` dict)."""
    fi = item.get("featured_image") or {}
    if not isinstance(fi, dict):
        fi = {}
    return {
        "credit": (fi.get("photo_credit") or item.get("photo_credit") or "").strip(),
        "copyright": (fi.get("photo_copyright") or item.get("photo_copyright") or "").strip(),
        "photographer": (fi.get("photo_photographer") or item.get("photo_photographer") or "").strip(),
        "license": (fi.get("photo_license") or item.get("photo_license") or "").strip(),
        "source_url": (fi.get("photo_source_url") or item.get("photo_source_url") or "").strip(),
    }


def _content_has_missing_image_attribution(item: dict) -> bool:
    """True iff any inline ``<img>`` in the article body lacks a credit in
    ``image_attributions``, OR the article has *any* featured image
    (uploaded, imported, or external) without a credit. Drives the
    Content Library "!" badge and blocks publish-to-News-API."""
    # 1) ANY featured image (uploaded / imported / external) must have a credit
    if _get_featured_image_url(item):
        if not _get_featured_credit_fields(item)["credit"]:
            return True

    # 2) Every inline body image must have an entry with at least a credit
    body = item.get("body") or ""
    if not body:
        return False
    attrs = item.get("image_attributions") or {}
    if not isinstance(attrs, dict):
        attrs = {}
    for url in _iter_inline_img_srcs(body):
        if not url or url.startswith("data:") or "/None/" in url or "/None_" in url:
            continue
        if not _attribution_is_filled(attrs.get(url)):
            return True
    return False


# ── Image rights / inline body image attributions ──

_INLINE_IMG_SRC_RE = re.compile(r'<img[^>]+src=["\']([^"\']+)["\']', re.IGNORECASE)
_QR_IMG_RE = re.compile(r'<img\b[^>]*\bclass=["\'][^"\']*\bclara-qr\b[^>]*>', re.IGNORECASE)


def _iter_inline_img_srcs(body: str):
    """Inline <img> srcs, excluding self-generated QR codes (no image rights needed)."""
    for m in _INLINE_IMG_SRC_RE.finditer(_QR_IMG_RE.sub("", body)):
        yield (m.group(1) or "").strip()


def _detect_body_images(body: str) -> List[str]:
    """Return every <img src> URL found in the article HTML, in document
    order, deduplicated. Skips base64 data URIs and corrupt `/None/` paths.
    """
    if not body:
        return []
    seen = []
    for url in _iter_inline_img_srcs(body):
        if not url or url.startswith("data:"):
            continue
        if "/None/" in url or "/None_" in url:
            continue
        if url not in seen:
            seen.append(url)
    return seen


def _build_image_rights_status(item: dict) -> dict:
    """Compute an at-a-glance status of image attributions for an article.

    Returns:
        {
          images: [{ url, credit, photographer, license, source_url, has_credit }],
          missing: int,
          all_credited: bool,
          total: int,
          featured: { url, credit, photographer, license, source_url, has_credit } | None,
          featured_credited: bool | None,
        }
    """
    attrs = (item.get("image_attributions") or {}) if isinstance(item.get("image_attributions"), dict) else {}
    body_imgs = _detect_body_images(item.get("body") or "")
    images = []
    missing = 0
    for url in body_imgs:
        norm = _normalize_attribution(attrs.get(url))
        has = bool((norm.get("credit") or "").strip())
        if not has:
            missing += 1
        images.append({
            "url": url,
            "credit": norm.get("credit") or "",
            "photographer": norm.get("photographer") or "",
            "license": norm.get("license") or "",
            "source_url": norm.get("source_url") or "",
            "has_credit": has,
        })

    featured_credited = None
    featured = None
    featured_url = _get_featured_image_url(item)
    if featured_url:
        creds = _get_featured_credit_fields(item)
        credit = creds["credit"]
        featured_credited = bool(credit)
        if not featured_credited:
            missing += 1
        featured = {
            "url": featured_url,
            "credit": credit,
            "photographer": creds["photographer"],
            "license": creds["license"],
            "source_url": creds["source_url"],
            "copyright": creds["copyright"],
            "has_credit": featured_credited,
        }

    return {
        "images": images,
        "featured": featured,
        "missing": missing,
        "total": len(images) + (1 if featured is not None else 0),
        "all_credited": missing == 0,
        "featured_credited": featured_credited,
    }


@content_router.get("/{content_id}/image-rights")
async def get_image_rights(
    content_id: str,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Return every image embedded in the article body together with its
    current attribution (if any) — drives the "Image rights" panel in
    the article editor."""
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        query["team_id"] = current_user.get("team_id")
    content = await db.content_items.find_one(query, {"_id": 0})
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    return _build_image_rights_status(content)


class ImageRightsUpdate(BaseModel):
    """Map of ``<img src>`` URL → structured attribution object.

    Each attribution can include:
        * ``credit``       — bron / agentschap (e.g. "Belga", "Reuters")
        * ``photographer`` — fotograaf naam
        * ``license``      — licentietype ("CC-BY-4.0", "Eigen werk", "Aankoop", …)
        * ``source_url``   — URL naar het origineel

    For backwards compatibility a plain string is interpreted as ``credit``.
    Passing an empty object or an empty string clears that entry.
    """
    attributions: Dict[str, object]


@content_router.put("/{content_id}/image-rights")
async def update_image_rights(
    content_id: str,
    payload: ImageRightsUpdate,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin),
):
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        query["team_id"] = current_user.get("team_id")
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")

    current = dict(content.get("image_attributions") or {}) if isinstance(content.get("image_attributions"), dict) else {}
    for url, entry in (payload.attributions or {}).items():
        if not url:
            continue
        norm = _normalize_attribution(entry)
        # Cleared entry → drop it. Any filled field keeps the record.
        if not any(norm.get(k) for k in ("credit", "photographer", "license", "source_url")):
            current.pop(url, None)
        else:
            current[url] = norm

    now = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": {"image_attributions": current, "updated_at": now}},
    )
    refreshed = await db.content_items.find_one({"id": content_id}, {"_id": 0})
    return _build_image_rights_status(refreshed)


@content_router.delete("/{content_id}/featured-image")
async def delete_content_featured_image(
    content_id: str,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Delete the featured image from a content item."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    featured_image = content.get("featured_image")
    if featured_image:
        storage_key = featured_image.get("file_storage_key", "")
        if storage_key.startswith("content/") and is_s3_configured():
            try:
                await delete_file_from_s3(storage_key)
            except Exception:
                pass
        else:
            file_path = UPLOADS_DIR / storage_key
            if file_path.exists():
                file_path.unlink()
    
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": {"featured_image": None, "updated_at": datetime.now(timezone.utc).isoformat()}}
    )
    
    return {"success": True}


# ============== SITE-SPECIFIC FEATURED IMAGE ROUTES ==============

@content_router.get("/{content_id}/featured-images", response_model=List[FeaturedImageResponse])
async def get_featured_images(
    content_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get all featured images for a content item."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    images = await db.content_item_featured_images.find(
        {"content_item_id": content_id},
        {"_id": 0}
    ).to_list(100)
    
    for img in images:
        site = await db.wordpress_sites.find_one({"id": img["wordpress_site_id"]}, {"_id": 0})
        img["wordpress_site_name"] = site["name"] if site else "Unknown"
    
    return images


@content_router.post("/{content_id}/featured-images/{site_id}", response_model=FeaturedImageResponse)
@syncs_article_media
async def upload_featured_image(
    content_id: str,
    site_id: str,
    request: Request,
    file: UploadFile = File(...),
    current_user: dict = Depends(require_editor_or_admin)
):
    """Upload a featured image for a specific WordPress site to S3."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    # WordPress site query - support multisite
    site_query = {"id": site_id}
    if main_site_id:
        site_query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        site_query["team_id"] = current_user.get('team_id')
    
    site = await db.wordpress_sites.find_one(site_query)
    if not site:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    
    allowed_types = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/heic', 'image/heif']
    content_type = file.content_type or mimetypes.guess_type(file.filename)[0]
    if content_type not in allowed_types:
        raise HTTPException(status_code=400, detail=f"Invalid file type. Allowed: {', '.join(allowed_types)}")
    
    # Delete existing image if any
    existing = await db.content_item_featured_images.find_one({
        "content_item_id": content_id,
        "wordpress_site_id": site_id
    })
    if existing:
        old_key = existing.get("file_storage_key", "")
        if old_key.startswith("featured/") and is_s3_configured():
            try:
                await delete_file_from_s3(old_key)
            except Exception:
                pass
        else:
            old_file = UPLOADS_DIR / old_key
            if old_file.exists():
                old_file.unlink()
        await db.content_item_featured_images.delete_one({"id": existing["id"]})
    
    # Read file content
    file_content = await file.read()
    file_size = len(file_content)
    
    # Save to S3 or local
    file_ext = Path(file.filename).suffix or '.jpg'
    scope_segment = (
        await get_main_site_id_from_header(request)
        or current_user.get('team_id')
        or content.get('main_site_id')
        or content.get('team_id')
        or 'shared'
    )
    storage_key = f"featured/{scope_segment}/{content_id}_{site_id}_{uuid.uuid4().hex[:8]}{file_ext}"
    s3_url = None
    
    if is_s3_configured():
        try:
            result = await upload_file_to_s3(file_content, storage_key, content_type, main_site_id=main_site_id)
            s3_url = result['url']
        except HTTPException:
            raise
        except Exception as e:
            raise HTTPException(status_code=500, detail=f"Failed to upload: {str(e)}")
    else:
        raise HTTPException(status_code=503, detail="Object storage is not configured")
    
    now = datetime.now(timezone.utc).isoformat()
    image_doc = {
        "id": str(uuid.uuid4()),
        "content_item_id": content_id,
        "wordpress_site_id": site_id,
        "file_storage_key": storage_key,
        "s3_url": s3_url,
        "file_name": file.filename,
        "mime_type": content_type,
        "size": file_size,
        "wp_media_id": None,
        "wp_media_url": None,
        "sync_status": "not_synced",
        "sync_error_message": None,
        "last_synced_at": None,
        "created_at": now,
        "updated_at": now
    }
    
    await db.content_item_featured_images.insert_one(image_doc)
    image_doc.pop("_id", None)
    image_doc["wordpress_site_name"] = site["name"]
    
    return image_doc


@content_router.put("/{content_id}/featured-images/{site_id}/attribution")
async def update_featured_image_attribution_per_site(
    content_id: str,
    site_id: str,
    data: FeaturedImageAttributionUpdate,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Attach copyright/credit metadata to a site-specific featured image.

    These fields are forwarded:
      • WordPress: into the WP media caption / alt_text / description.
      • Clara News API: as `image_attribution` in the article payload.
    """
    await get_main_site_id_from_header(request)
    img = await db.content_item_featured_images.find_one({
        "content_item_id": content_id,
        "wordpress_site_id": site_id,
    })
    if not img:
        raise HTTPException(status_code=404, detail="Featured image not found")

    now = datetime.now(timezone.utc).isoformat()
    update = {
        "photo_credit": data.photo_credit,
        "photo_copyright": data.photo_copyright,
        "photo_source_url": data.photo_source_url,
        "updated_at": now,
    }
    await db.content_item_featured_images.update_one(
        {"content_item_id": content_id, "wordpress_site_id": site_id},
        {"$set": update},
    )
    updated = await db.content_item_featured_images.find_one(
        {"content_item_id": content_id, "wordpress_site_id": site_id},
        {"_id": 0},
    )
    return {"success": True, "featured_image": updated}


@content_router.delete("/{content_id}/featured-images/{site_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_featured_image(
    content_id: str,
    site_id: str,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin)
):
    """Delete a featured image for a specific WordPress site."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    image = await db.content_item_featured_images.find_one({
        "content_item_id": content_id,
        "wordpress_site_id": site_id
    })
    if not image:
        raise HTTPException(status_code=404, detail="Featured image not found")
    
    storage_key = image.get("file_storage_key", "")
    if storage_key.startswith("featured/") and is_s3_configured():
        try:
            await delete_file_from_s3(storage_key)
        except Exception:
            pass
    else:
        file_path = UPLOADS_DIR / storage_key
        if file_path.exists():
            file_path.unlink()
    
    await db.content_item_featured_images.delete_one({"id": image["id"]})


# ============== PUBLISH STATUS ==============

@content_router.get("/{content_id}/publish/{site_id}")
async def get_publish_status(
    content_id: str,
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get publish status for a content item on a specific site."""
    # Support multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    # Build query supporting both team_id and main_site_id
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        query["team_id"] = current_user.get('team_id')
    
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    
    publish_record = await db.content_item_publishes.find_one(
        {"content_item_id": content_id, "wordpress_site_id": site_id},
        {"_id": 0}
    )
    
    if not publish_record:
        return {"sync_status": "not_synced"}
    
    site = await db.wordpress_sites.find_one({"id": site_id}, {"_id": 0})
    publish_record["wordpress_site_name"] = site["name"] if site else "Unknown"
    
    return publish_record


def require_support_staff(current_user: dict = Depends(get_current_user)):
    """Koodh Support Staff only (users with is_support_staff)."""
    if not current_user.get("is_support_staff"):
        raise HTTPException(status_code=403, detail="Only Koodh Support can do this")
    return current_user


@content_router.post("/unpublish-all-news")
async def unpublish_all_news_articles(
    request: Request,
    current_user: dict = Depends(require_support_staff),
    include_wordpress: bool = False,
    soft_delete: bool = False,
    scope: str = "published",
):
    """Koodh Support only kill switch — unpublishes EVERY content item served by the
    Clara News API for the active main site.

    Modes (all scoped by X-Main-Site-ID):
      - default: revert `status: published → ready`. Drafts safe. News API
        empties immediately because the public filter requires `status==published`.
      - `?include_wordpress=true`: ALSO call DELETE on each WordPress post
        (moves them to WP trash). Stops short of wiping the WP site.
      - `?soft_delete=true`: marks every targeted item with `deleted_at` so
        they vanish from the Content Library list as well (recoverable from
        the Trash view).
      - `?scope=all`: target every non-deleted item on this main site, not
        just the ones currently marked `published`. Required when the button
        is meant to *clear the whole library*.
    """
    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id:
        raise HTTPException(status_code=400, detail="X-Main-Site-ID header is required")

    now_iso = datetime.now(timezone.utc).isoformat()
    if scope == "all":
        # Everything still alive on this main site
        base_query = {
            "main_site_id": main_site_id,
            "deleted_at": {"$exists": False},
        }
    else:
        base_query = {"main_site_id": main_site_id, "status": "published"}

    affected_ids = [
        d["id"] for d in await db.content_items.find(base_query, {"_id": 0, "id": 1}).to_list(10000)
    ]

    wp_results = {"deleted": 0, "failed": 0, "details": []}
    if include_wordpress and affected_ids:
        from services.security.encryption import decrypt as dec_field
        records = await db.content_item_publishes.find(
            {"content_item_id": {"$in": affected_ids}, "wp_post_id": {"$ne": None}},
        ).to_list(20000)
        # Group by site to reuse the http client + auth headers
        by_site: dict[str, list[dict]] = {}
        for r in records:
            by_site.setdefault(r.get("wordpress_site_id"), []).append(r)

        async with httpx.AsyncClient(timeout=30.0) as client:
            for site_id, recs in by_site.items():
                site = await db.wordpress_sites.find_one({"id": site_id})
                if not site or not site.get("is_active"):
                    continue
                pw = dec_field(site.get("app_password")) or ""
                credentials = f"{site['username']}:{pw}"
                auth_header = base64.b64encode(credentials.encode()).decode()
                headers = {"Authorization": f"Basic {auth_header}"}
                for rec in recs:
                    endpoint = f"{site['wp_base_url'].rstrip('/')}/wp-json/wp/v2/{rec.get('wp_post_type', 'post')}s/{rec['wp_post_id']}"
                    try:
                        resp = await client.delete(endpoint, headers=headers)
                        if resp.status_code in (200, 201):
                            wp_results["deleted"] += 1
                            await db.content_item_publishes.update_one(
                                {"_id": rec["_id"]},
                                {"$set": {"sync_status": "deleted", "wp_post_id": None}},
                            )
                        else:
                            wp_results["failed"] += 1
                            wp_results["details"].append({
                                "site": site.get("name"),
                                "wp_post_id": rec["wp_post_id"],
                                "http": resp.status_code,
                            })
                    except Exception as e:
                        wp_results["failed"] += 1
                        wp_results["details"].append({
                            "site": site.get("name"),
                            "wp_post_id": rec.get("wp_post_id"),
                            "error": str(e)[:120],
                        })

    # Now do the local status flip (and optionally the soft delete)
    update_set = {
        "status": "ready",
        "unpublished_at": now_iso,
        "updated_at": now_iso,
    }
    if soft_delete:
        update_set["deleted_at"] = now_iso
        update_set["deleted_by"] = current_user["id"]
    res = await db.content_items.update_many(base_query, {"$set": update_set})

    await log_action(
        action="Bulk unpublished News API articles",
        category="content",
        user_id=current_user["id"],
        user_email=current_user.get("email"),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="bulk_unpublish",
        details={
            "unpublished_count": res.modified_count,
            "include_wordpress": include_wordpress,
            "soft_delete": soft_delete,
            "wordpress": wp_results if include_wordpress else None,
        },
    )

    return {
        "unpublished": res.modified_count,
        "main_site_id": main_site_id,
        "unpublished_at": now_iso,
        "wordpress": wp_results if include_wordpress else None,
        "soft_deleted": soft_delete,
    }


@content_router.post("/{content_id}/publish-clara")
async def publish_via_clara_api(
    content_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Publish a content item directly via Clara's News API (no WordPress).

    Sets `status='published'` and `published_at=now()` on the content item so
    it is immediately served by `/api/news/{site_slug}/{category_slug}` and
    `/api/news/articles/{article_id}`.

    Requires the parent main_site to have the `clara_publish` feature enabled.
    """
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        query["team_id"] = current_user.get("team_id")
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")

    site = await db.main_sites.find_one({"id": content["main_site_id"]}, {"_id": 0, "enabled_features": 1, "slug": 1, "site_type": 1})
    if not site:
        raise HTTPException(status_code=404, detail="Main site not found for this content item")
    # News API publishing is a baseline platform capability — every main site
    # gets it by default, no feature flag required.

    # Mirror the WordPress flow: only approved items may be published.
    if content.get("approval_status") != "approved":
        raise HTTPException(
            status_code=409,
            detail="Content must be approved before it can be published. Submit it for approval and have an admin approve it first.",
        )

    # News API requires a featured image (mirrors the WordPress publish rule).
    if not await _content_has_any_image(content):
        raise HTTPException(
            status_code=409,
            detail="Add a featured image before publishing to the API. It becomes the article's main photo.",
        )

    # Image rights: every image (featured + inline body) must carry at least
    # a credit/source. This enforces the photographer/agency licensing rule.
    if _content_has_missing_image_attribution(content):
        raise HTTPException(
            status_code=409,
            detail=(
                "One or more images in this article are missing rights "
                "(source / photographer / license). Fill in the image rights "
                "before publishing."
            ),
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": {"status": "published", "published_at": now_iso, "clara_published_at": now_iso, "updated_at": now_iso}},
    )

    # Best-effort slug — generate from title if missing
    slug_to_use = content.get("slug")
    if not slug_to_use:
        import re
        base = re.sub(r"[^a-z0-9]+", "-", (content.get("title") or content_id).lower()).strip("-") or content_id
        slug_to_use = base
        await db.content_items.update_one({"id": content_id}, {"$set": {"slug": slug_to_use}})

    public_url = f"/api/news/articles/{slug_to_use}"
    return {
        "status": "published",
        "published_at": now_iso,
        "slug": slug_to_use,
        "public_url": public_url,
        "site_slug": site.get("slug"),
    }


@content_router.post("/{content_id}/unpublish-clara")
async def unpublish_via_clara_api(
    content_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Revert a Clara-published item back to draft. The article disappears
    from the public News API immediately.
    """
    main_site_id = await get_main_site_id_from_header(request)
    query = {"id": content_id}
    if main_site_id:
        query["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        query["team_id"] = current_user.get("team_id")
    content = await db.content_items.find_one(query)
    if not content:
        raise HTTPException(status_code=404, detail="Content item not found")
    now_iso = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_one(
        {"id": content_id},
        {"$set": {"status": "ready", "clara_published_at": None, "updated_at": now_iso}},
    )
    return {"status": "ready", "unpublished_at": now_iso}



# ============== BULK NEWS API PUBLISH ==============


def _content_has_image(item: dict) -> bool:
    """True if item carries a featured image inline (no DB lookup)."""
    fi = item.get("featured_image") or {}
    if fi.get("s3_url") or fi.get("file_storage_key") or fi.get("url"):
        return True
    if item.get("external_featured_image") or item.get("imported_image_url"):
        return True
    # A looping video or an animation (countdown / HTML scene) is the cover too.
    if (item.get("featured_video") or {}).get("url") or (item.get("image_animation") or {}).get("kind"):
        return True
    return False


async def _content_has_any_image(item: dict) -> bool:
    """True if either inline featured image OR a per-site featured image exists."""
    if _content_has_image(item):
        return True
    has = await db.content_item_featured_images.find_one(
        {"content_item_id": item["id"]}, {"_id": 0, "id": 1}
    )
    return bool(has)


class BulkPublishClaraRequest(BaseModel):
    content_ids: List[str]


@content_router.post("/bulk-publish-clara")
async def bulk_publish_via_clara(
    payload: BulkPublishClaraRequest,
    request: Request,
    current_user: dict = Depends(get_current_user),
):
    """Publish many content items to the Clara News API in one round-trip.

    All items must belong to the active main site (resolved from X-Main-Site-ID).
    The site must have the `clara_publish` feature enabled.

    Returns per-item status so the UI can show success/error counts.
    """
    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id:
        raise HTTPException(status_code=400, detail="X-Main-Site-ID header is required for bulk publish")

    site = await db.main_sites.find_one(
        {"id": main_site_id}, {"_id": 0, "enabled_features": 1, "slug": 1}
    )
    if not site:
        raise HTTPException(status_code=404, detail="Main site not found")
    # News API publishing is a baseline platform capability — every main site
    # gets it by default, no feature flag required.

    if not payload.content_ids:
        raise HTTPException(status_code=400, detail="content_ids must not be empty")

    items = await db.content_items.find(
        {"id": {"$in": payload.content_ids}, "main_site_id": main_site_id},
        {"_id": 0, "id": 1, "title": 1, "slug": 1, "approval_status": 1, "featured_image": 1, "external_featured_image": 1, "imported_image_url": 1, "body": 1, "image_attributions": 1},
    ).to_list(len(payload.content_ids))
    by_id = {i["id"]: i for i in items}

    # Pre-fetch per-site featured images so we can validate "has an image"
    # without N+1 queries.
    has_per_site_image: set[str] = set()
    async for img in db.content_item_featured_images.find(
        {"content_item_id": {"$in": payload.content_ids}}, {"_id": 0, "content_item_id": 1}
    ):
        has_per_site_image.add(img["content_item_id"])

    import re
    now_iso = datetime.now(timezone.utc).isoformat()
    results = []
    for cid in payload.content_ids:
        item = by_id.get(cid)
        if not item:
            results.append({"content_id": cid, "status": "skipped", "reason": "not in this main site"})
            continue
        if item.get("approval_status") != "approved":
            results.append({"content_id": cid, "status": "skipped", "reason": "not_approved"})
            continue
        if not _content_has_image(item) and cid not in has_per_site_image:
            results.append({"content_id": cid, "status": "skipped", "reason": "missing_featured_image"})
            continue
        if _content_has_missing_image_attribution(item):
            results.append({"content_id": cid, "status": "skipped", "reason": "missing_image_rights"})
            continue
        slug_to_use = item.get("slug")
        if not slug_to_use:
            base = re.sub(r"[^a-z0-9]+", "-", (item.get("title") or cid).lower()).strip("-") or cid
            slug_to_use = base
        await db.content_items.update_one(
            {"id": cid},
            {"$set": {
                "status": "published",
                "published_at": now_iso,
                "clara_published_at": now_iso,
                "updated_at": now_iso,
                "slug": slug_to_use,
            }},
        )
        results.append({
            "content_id": cid,
            "status": "published",
            "slug": slug_to_use,
            "public_url": f"/api/news/articles/{slug_to_use}",
        })

    published_count = sum(1 for r in results if r["status"] == "published")
    skipped_count = sum(1 for r in results if r["status"] == "skipped")

    await log_action(
        action="Bulk published to Clara News API",
        category="content",
        user_id=current_user["id"],
        user_email=current_user.get("email"),
        main_site_id=main_site_id,
        target_type="bulk_publish",
        details={"published": published_count, "skipped": skipped_count},
    )
    return {
        "site_slug": site.get("slug"),
        "published": published_count,
        "skipped": skipped_count,
        "results": results,
        "published_at": now_iso,
    }



class BulkDeleteRequest(BaseModel):
    content_ids: List[str]


@content_router.post("/bulk-delete")
async def bulk_delete_content_items(
    payload: BulkDeleteRequest,
    request: Request,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Soft-delete many items in one go. WordPress cleanup is fire-and-forget
    so the response stays fast even when 50+ items are deleted at once."""
    main_site_id = await get_main_site_id_from_header(request)
    if not payload.content_ids:
        raise HTTPException(status_code=400, detail="content_ids must not be empty")

    base_query = {"id": {"$in": payload.content_ids}}
    if main_site_id:
        base_query["main_site_id"] = main_site_id
    elif current_user.get('team_id'):
        base_query["team_id"] = current_user.get('team_id')

    # Fetch only items the caller is allowed to touch
    items = await db.content_items.find(base_query, {"_id": 0, "id": 1, "title": 1}).to_list(len(payload.content_ids))
    found_ids = [it["id"] for it in items]
    if not found_ids:
        return {"deleted": 0, "skipped": len(payload.content_ids), "results": []}

    now = datetime.now(timezone.utc).isoformat()
    await db.content_items.update_many(
        {"id": {"$in": found_ids}},
        {"$set": {
            "deleted_at": now,
            "deleted_by": current_user['id'],
            "updated_at": now,
            # Drop from the public News API immediately
            "status": "draft",
        }}
    )

    from services.article_media import schedule_article_media_sync
    for cid in found_ids:
        schedule_article_media_sync(cid)  # mark their media usage as "in trash"


    # Audit + activity log per item
    for it in items:
        try:
            await create_content_audit_log(
                content_id=it["id"],
                action="deleted",
                user_id=current_user['id'],
                user_name=current_user.get('name', 'Unknown'),
                details=f"Bulk-deleted: {it.get('title', 'Unknown')}",
                ip_address=get_client_ip(request),
            )
        except Exception:
            pass

    await log_action(
        action=f"Bulk deleted {len(found_ids)} content items",
        category="content",
        user_id=current_user['id'],
        user_name=current_user.get('name'),
        user_email=current_user.get('email'),
        team_id=current_user.get('team_id'),
        main_site_id=main_site_id,
        ip_address=get_client_ip(request),
        target_type="bulk_delete",
        details={"count": len(found_ids), "ids": found_ids},
    )

    skipped = len(payload.content_ids) - len(found_ids)
    return {
        "deleted": len(found_ids),
        "skipped": skipped,
        "results": [{"content_id": cid, "status": "deleted"} for cid in found_ids],
    }



@content_router.post("/admin/mirror-wp-images")
async def mirror_wp_imported_images(
    request: Request,
    limit: int = 100,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Backfill: mirror every WP-imported article's `external_featured_image`
    or `imported_image_url` to our S3 bucket, then set `featured_image` to
    the resulting dict. Idempotent — skips items that already have an
    `featured_image.s3_url` matching `mirrored_from`.

    Run per main-site context (X-Main-Site-ID header). Returns counts of
    mirrored / skipped / failed items so the editor can track progress.
    """
    from services.url_mirror import mirror_url_to_s3  # local import — avoids
                                                       # cycles for content.py

    main_site_id = await get_main_site_id_from_header(request)
    q: dict = {
        "$or": [
            {"external_featured_image": {"$ne": None, "$exists": True}},
            {"imported_image_url": {"$ne": None, "$exists": True}},
        ],
        "$and": [
            {"$or": [
                {"featured_image": None},
                {"featured_image": {"$exists": False}},
                {"featured_image.s3_url": {"$exists": False}},
                {"featured_image.s3_url": None},
                {"featured_image.s3_url": ""},
            ]},
        ],
    }
    if main_site_id:
        q["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        q["team_id"] = current_user.get("team_id")

    items = await db.content_items.find(
        q,
        {"_id": 0, "id": 1, "title": 1, "external_featured_image": 1,
         "imported_image_url": 1, "source": 1, "source_url": 1,
         "featured_image": 1, "main_site_id": 1, "team_id": 1},
    ).to_list(limit)

    mirrored = 0
    skipped = 0
    failed = 0
    for item in items:
        url = (item.get("external_featured_image") or item.get("imported_image_url") or "").strip()
        if not url:
            skipped += 1
            continue
        prior = item.get("featured_image") or {}
        if isinstance(prior, dict) and prior.get("s3_url") and prior.get("mirrored_from") == url:
            skipped += 1
            continue
        res = await mirror_url_to_s3(
            url,
            main_site_id=item.get("main_site_id"),
            team_id=item.get("team_id"),
            user_id=current_user.get("id"),
            user_name=current_user.get("name"),
            folder="imported-wp",
        )
        if not res:
            failed += 1
            continue
        site_name = item.get("source") or "WordPress"
        fi = {
            **res,
            "url": res["s3_url"],
            "alt_text": item.get("title") or "",
            "photo_credit": (prior.get("photo_credit") if isinstance(prior, dict) else None) or site_name,
            "photo_copyright": (prior.get("photo_copyright") if isinstance(prior, dict) else None) or site_name,
            "photo_source_url": (prior.get("photo_source_url") if isinstance(prior, dict) else None) or item.get("source_url"),
            "photo_photographer": (prior.get("photo_photographer") if isinstance(prior, dict) else None),
            "photo_license": (prior.get("photo_license") if isinstance(prior, dict) else None),
        }
        await db.content_items.update_one(
            {"id": item["id"]},
            {"$set": {"featured_image": fi, "updated_at": datetime.now(timezone.utc).isoformat()}},
        )
        mirrored += 1

    return {
        "scanned": len(items),
        "mirrored": mirrored,
        "skipped": skipped,
        "failed": failed,
        "limit": limit,
        "has_more": len(items) == limit,
    }


@content_router.post("/admin/cleanup-none-images")
async def cleanup_none_image_paths(
    request: Request,
    dry_run: bool = True,
    current_user: dict = Depends(require_editor_or_admin),
):
    """Find legacy ``content_items`` whose featured/external image URL still
    points at a corrupt ``/None/`` or ``/None_`` S3 path (caused by an old
    upload bug that has since been fixed). Clears those URL fields so the
    public API falls back to the next available image source.

    Scoped to the editor's main site (or team when no site header is set).
    Pass ``dry_run=false`` to actually persist the cleanup; default is a
    safe preview that only reports counts/IDs.
    """
    main_site_id = await get_main_site_id_from_header(request)
    pattern = {"$regex": "/None[/_]"}
    or_clauses = [
        {"featured_image.s3_url": pattern},
        {"featured_image.url": pattern},
        {"featured_image_url": pattern},
        {"image_url": pattern},
        {"cover_image_url": pattern},
        {"external_featured_image": pattern},
        {"imported_image_url": pattern},
    ]
    q: dict = {"$or": or_clauses}
    if main_site_id:
        q["main_site_id"] = main_site_id
    elif current_user.get("team_id"):
        q["team_id"] = current_user.get("team_id")

    cursor = db.content_items.find(q, {
        "_id": 0, "id": 1, "title": 1,
        "featured_image": 1, "featured_image_url": 1,
        "image_url": 1, "cover_image_url": 1,
        "external_featured_image": 1, "imported_image_url": 1,
    })
    affected: list[dict] = []
    updated = 0
    async for item in cursor:
        unset_fields: dict = {}
        fi = item.get("featured_image") or {}
        if isinstance(fi, dict):
            s3u = fi.get("s3_url") or ""
            u = fi.get("url") or ""
            if "/None/" in s3u or "/None_" in s3u or "/None/" in u or "/None_" in u:
                # Drop the whole broken featured_image dict so the public
                # serializer falls back to the next URL source / inline.
                unset_fields["featured_image"] = ""
        for k in ("featured_image_url", "image_url", "cover_image_url",
                  "external_featured_image", "imported_image_url"):
            v = item.get(k) or ""
            if "/None/" in v or "/None_" in v:
                unset_fields[k] = ""
        if not unset_fields:
            continue
        affected.append({
            "id": item["id"],
            "title": item.get("title") or "",
            "cleared_fields": list(unset_fields.keys()),
        })
        if not dry_run:
            await db.content_items.update_one(
                {"id": item["id"]},
                {"$unset": unset_fields,
                 "$set": {"updated_at": datetime.now(timezone.utc).isoformat()}},
            )
            updated += 1

    if not dry_run and updated:
        await log_action(
            action=f"Cleared /None/ image refs on {updated} content items",
            category="content",
            user_id=current_user['id'],
            user_name=current_user.get('name'),
            user_email=current_user.get('email'),
            team_id=current_user.get('team_id'),
            main_site_id=main_site_id,
            ip_address=get_client_ip(request),
            target_type="cleanup_none_images",
            details={"updated": updated, "ids": [a["id"] for a in affected[:50]]},
        )

    return {
        "dry_run": dry_run,
        "matched": len(affected),
        "updated": updated,
        "items": affected[:200],
    }
