"""WordPress integration routes.

SECURITY REQUIREMENTS:
- Uses WordPress Application Passwords (NOT normal login passwords)
- Credentials are never returned via API or UI
- Each WordPress site should use a dedicated service account (NOT Administrator)
- Service account minimum capabilities: edit_posts, publish_posts, upload_files
- 2FA on WordPress human accounts works independently of app passwords
- Failed authentication attempts are logged for audit
- Sites can be disabled via is_active toggle without deleting credentials
"""
from fastapi import APIRouter, HTTPException, Depends, status, Request
from typing import List
from datetime import datetime, timezone
import uuid
import httpx
import base64
import aiofiles
import logging

from database import db, UPLOADS_DIR
from services.s3_storage import get_file_from_s3, is_s3_configured
from services.url_mirror import mirror_url_to_s3
from models.wordpress import (
    WordPressSiteCreate, WordPressSiteUpdate, WordPressSiteResponse,
    PublishToWordPressRequest, PublishResponse, PublishResult,
    WordPressConnectionTestResponse
)
from services.auth import get_current_user
from services.main_site_context import get_main_site_id_from_header, get_effective_role
from services.audit import log_action
from services.security.encryption import encrypt as enc_field, decrypt as dec_field
from services.security.ssrf import assert_public_url, UnsafeURLError

# Security audit logger for WordPress integration
wp_audit_logger = logging.getLogger("wordpress.audit")
wp_audit_logger.setLevel(logging.INFO)

wordpress_router = APIRouter(prefix="/wordpress", tags=["WordPress"])


async def _check_wp_url(url: str, current_user: dict) -> None:
    """Clara calls this address with the stored WordPress password. A site admin
    may only point it at a public http(s) address, never at Clara's own server
    or internal network (SSRF). Koodh network admins keep their own choice."""
    if current_user.get("is_network_admin") or current_user.get("is_system_admin"):
        return
    try:
        await assert_public_url(url)
    except UnsafeURLError as e:
        raise HTTPException(status_code=400, detail=f"WordPress URL not allowed: {e}")


@wordpress_router.get("/sites", response_model=List[WordPressSiteResponse])
async def get_wordpress_sites(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get all WordPress sites for the team, filtered by main_site_id if in multisite context."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"main_site_id": main_site_id}
    else:
        query = {"team_id": current_user.get('team_id')}
    
    sites = await db.wordpress_sites.find(
        query,
        {"_id": 0, "app_password": 0}
    ).to_list(100)
    return sites


@wordpress_router.get("/sites/{site_id}", response_model=WordPressSiteResponse)
async def get_wordpress_site(
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Get a single WordPress site, with main_site_id isolation."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": site_id, "main_site_id": main_site_id}
    else:
        query = {"id": site_id, "team_id": current_user.get('team_id')}
    
    site = await db.wordpress_sites.find_one(query, {"_id": 0, "app_password": 0})
    if not site:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    return site


@wordpress_router.post("/sites", response_model=WordPressSiteResponse, status_code=status.HTTP_201_CREATED)
async def create_wordpress_site(
    request: Request,
    site_data: WordPressSiteCreate,
    current_user: dict = Depends(get_current_user)
):
    """Create a new WordPress site connection (admin only), with main_site_id isolation."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    await _check_wp_url(site_data.wp_base_url, current_user)
    site_id = str(uuid.uuid4())
    now = datetime.now(timezone.utc).isoformat()
    
    # Get main_site_id from header for multisite context
    main_site_id = await get_main_site_id_from_header(request)
    
    site_doc = {
        "id": site_id,
        "team_id": current_user.get('team_id'),
        "main_site_id": main_site_id,  # Store main_site_id for multisite isolation
        "name": site_data.name,
        "wp_base_url": site_data.wp_base_url.rstrip('/'),
        "username": site_data.username,
        "app_password": enc_field(site_data.app_password),
        "default_post_type": site_data.default_post_type,
        "default_publish_status": site_data.default_publish_status,
        "is_active": site_data.is_active,
        "created_at": now,
        "updated_at": now
    }
    
    await db.wordpress_sites.insert_one(site_doc)
    
    del site_doc["app_password"]
    site_doc.pop("_id", None)
    return site_doc


@wordpress_router.put("/sites/{site_id}", response_model=WordPressSiteResponse)
async def update_wordpress_site(
    site_id: str,
    request: Request,
    site_data: WordPressSiteUpdate,
    current_user: dict = Depends(get_current_user)
):
    """Update a WordPress site connection (admin only), with main_site_id isolation."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": site_id, "main_site_id": main_site_id}
    else:
        query = {"id": site_id, "team_id": current_user.get('team_id')}
    
    site = await db.wordpress_sites.find_one(query)
    if not site:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    
    update_dict = {k: v for k, v in site_data.model_dump().items() if v is not None}
    if "wp_base_url" in update_dict:
        await _check_wp_url(update_dict["wp_base_url"], current_user)
        update_dict["wp_base_url"] = update_dict["wp_base_url"].rstrip('/')
    # Zero Trust: encrypt rotated credentials before persisting
    if "app_password" in update_dict and update_dict["app_password"]:
        update_dict["app_password"] = enc_field(update_dict["app_password"])
    update_dict["updated_at"] = datetime.now(timezone.utc).isoformat()
    
    await db.wordpress_sites.update_one(
        {"id": site_id},
        {"$set": update_dict}
    )
    
    updated_site = await db.wordpress_sites.find_one(
        {"id": site_id},
        {"_id": 0, "app_password": 0}
    )
    return updated_site


@wordpress_router.delete("/sites/{site_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_wordpress_site(
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Delete a WordPress site connection (admin only), with main_site_id isolation."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": site_id, "main_site_id": main_site_id}
    else:
        query = {"id": site_id, "team_id": current_user.get('team_id')}
    
    # Look up the site name BEFORE deletion so we can also clean up
    # stale `source` values on imported content (the `source` field was
    # historically set to the WordPress site name during import).
    site_doc = await db.wordpress_sites.find_one(query, {"_id": 0, "name": 1, "main_site_id": 1})

    result = await db.wordpress_sites.delete_one(query)
    if result.deleted_count == 0:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    
    await db.content_item_publishes.delete_many({"wordpress_site_id": site_id})

    # Clear stale `source` from any content_items that referenced this WP site.
    # Match case-insensitively on the site's display name so imported items
    # (`source: "MFY"`) no longer appear filed under a deleted WordPress.
    if site_doc and site_doc.get("name") and site_doc.get("main_site_id"):
        import re as _re
        name_pattern = f"^{_re.escape(site_doc['name'])}$"
        cleared = await db.content_items.update_many(
            {
                "main_site_id": site_doc["main_site_id"],
                "source": {"$regex": name_pattern, "$options": "i"},
            },
            {"$unset": {"source": ""}},
        )
        await log_action(
            action="WordPress site removed — cleared stale source tags",
            category="settings",
            user_id=current_user["id"],
            user_email=current_user.get("email"),
            target_type="wordpress_site",
            target_name=site_doc.get("name"),
            details={"cleared_source_count": cleared.modified_count},
        )


@wordpress_router.post("/sites/{site_id}/test", response_model=WordPressConnectionTestResponse)
async def test_wordpress_site(
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Test a WordPress site connection and verify user capabilities (admin only).
    
    Security checks performed:
    - Validates application password authentication
    - Retrieves connected user info and role
    - Checks for required capabilities (edit_posts, upload_files)
    - Warns if connected as Administrator (security risk)
    """
    effective_role = await get_effective_role(request, current_user)
    if effective_role != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": site_id, "main_site_id": main_site_id}
    else:
        query = {"id": site_id, "team_id": current_user.get('team_id')}
    
    site = await db.wordpress_sites.find_one(query)
    if not site:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
            auth_string = f"{site['username']}:{dec_field(site['app_password'])}"
            auth_bytes = base64.b64encode(auth_string.encode()).decode()
            headers = {
                "Authorization": f"Basic {auth_bytes}",
                "Accept": "application/json",
                "User-Agent": "Clara-WordPress-Integration/1.0"
            }
            
            # Normalize the URL (ensure no double slashes, proper format)
            base_url = site['wp_base_url'].rstrip('/')
            api_url = f"{base_url}/wp-json/wp/v2/users/me?context=edit"
            
            # Log the attempt
            wp_audit_logger.info(
                f"WordPress connection test: attempting {api_url} for site={site['name']}"
            )
            
            # Test authentication and get user info
            response = await client.get(api_url, headers=headers)
            
            # Log response details for debugging
            wp_audit_logger.info(
                f"WordPress response: status={response.status_code}, "
                f"content_type={response.headers.get('content-type', 'unknown')}, "
                f"final_url={response.url}"
            )
            
            if response.status_code == 200:
                # Try to parse JSON response
                try:
                    user_data = response.json()
                except Exception as json_error:
                    # Response is not valid JSON - likely HTML error page
                    response_preview = response.text[:500] if response.text else "(empty response)"
                    
                    # Check if it's an HTML page
                    if response.text and ('<html' in response.text.lower() or '<!doctype' in response.text.lower()):
                        return WordPressConnectionTestResponse(
                            success=False,
                            message="WordPress REST API returned HTML instead of JSON",
                            error=f"The WordPress site returned an HTML page instead of JSON. This usually means:\n"
                                  f"1. The REST API is disabled or blocked by a security plugin\n"
                                  f"2. The site is behind a login wall or maintenance mode\n"
                                  f"3. A redirect is occurring to a different URL\n\n"
                                  f"Response preview: {response_preview[:200]}..."
                        )
                    else:
                        return WordPressConnectionTestResponse(
                            success=False,
                            message="Invalid JSON response from WordPress",
                            error=f"Parse error: {str(json_error)}. Response: {response_preview[:200]}"
                        )
                
                wp_user_name = user_data.get('name', 'Unknown')
                wp_user_roles = user_data.get('roles', [])
                wp_capabilities = user_data.get('capabilities', {})
                
                # Check for required capabilities
                has_edit_posts = wp_capabilities.get('edit_posts', False)
                has_upload_files = wp_capabilities.get('upload_files', False)
                has_publish_posts = wp_capabilities.get('publish_posts', False)
                
                # Security warning if Administrator
                is_administrator = 'administrator' in wp_user_roles
                
                warnings = []
                if is_administrator:
                    warnings.append("SECURITY: Connected as Administrator. Recommend using a dedicated service account with limited capabilities.")
                if not has_edit_posts:
                    warnings.append("Missing capability: edit_posts (required for publishing)")
                if not has_upload_files:
                    warnings.append("Missing capability: upload_files (required for featured images)")
                
                # Log successful connection
                wp_audit_logger.info(
                    f"WordPress connection test SUCCESS: site={site['name']} ({site_id}), "
                    f"wp_user={wp_user_name}, roles={wp_user_roles}, "
                    f"tested_by={current_user['email']} ({current_user['id']})"
                )
                
                return WordPressConnectionTestResponse(
                    success=True,
                    message=f"Connected as {wp_user_name}",
                    wp_user=wp_user_name,
                    wp_roles=wp_user_roles,
                    has_edit_posts=has_edit_posts,
                    has_upload_files=has_upload_files,
                    has_publish_posts=has_publish_posts,
                    is_administrator=is_administrator,
                    warnings=warnings if warnings else None
                )
            else:
                # Log failed authentication attempt
                wp_audit_logger.warning(
                    f"WordPress connection test FAILED: site={site['name']} ({site_id}), "
                    f"status={response.status_code}, tested_by={current_user['email']} ({current_user['id']})"
                )
                
                # Record failed attempt in database for audit trail
                await db.wordpress_auth_logs.insert_one({
                    "id": str(uuid.uuid4()),
                    "site_id": site_id,
                    "team_id": current_user.get('team_id'),
                    "event_type": "auth_failed",
                    "status_code": response.status_code,
                    "tested_by": current_user['id'],
                    "timestamp": now
                })
                
                return WordPressConnectionTestResponse(
                    success=False,
                    message=f"Authentication failed: {response.status_code}",
                    error=response.text[:200]
                )
    except httpx.TimeoutException:
        wp_audit_logger.warning(
            f"WordPress connection test TIMEOUT: site={site['name']} ({site_id}), "
            f"tested_by={current_user['email']} ({current_user['id']})"
        )
        return WordPressConnectionTestResponse(success=False, message="Connection timed out")
    except Exception as e:
        wp_audit_logger.error(
            f"WordPress connection test ERROR: site={site['name']} ({site_id}), "
            f"error={str(e)}, tested_by={current_user['email']} ({current_user['id']})"
        )
        return WordPressConnectionTestResponse(success=False, message=f"Connection error: {str(e)}")


@wordpress_router.post("/sites/{site_id}/sync-categories")
async def sync_wordpress_categories(
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Sync categories from WordPress to Clara for a specific site."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    """Sync categories from WordPress to Clara for a specific site.
    
    Fetches all categories from the WordPress site and creates/updates them in Clara's
    categories collection, linking them to the current main site.
    """
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": site_id, "main_site_id": main_site_id}
    else:
        query = {"id": site_id, "team_id": current_user.get('team_id')}
    
    site = await db.wordpress_sites.find_one(query)
    if not site:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    try:
        async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
            auth_string = f"{site['username']}:{dec_field(site['app_password'])}"
            auth_bytes = base64.b64encode(auth_string.encode()).decode()
            headers = {
                "Authorization": f"Basic {auth_bytes}",
                "Accept": "application/json"
            }
            
            # Fetch all categories from WordPress (paginate if needed)
            all_wp_categories = []
            page = 1
            per_page = 100
            
            while True:
                response = await client.get(
                    f"{site['wp_base_url']}/wp-json/wp/v2/categories",
                    headers=headers,
                    params={"per_page": per_page, "page": page}
                )
                
                if response.status_code != 200:
                    raise HTTPException(
                        status_code=response.status_code,
                        detail=f"Failed to fetch WordPress categories: {response.text[:200]}"
                    )
                
                categories = response.json()
                if not categories:
                    break
                
                all_wp_categories.extend(categories)
                
                # Check if there are more pages
                total_pages = int(response.headers.get('X-WP-TotalPages', 1))
                if page >= total_pages:
                    break
                page += 1
            
            # Sync categories to Clara
            synced = 0
            created = 0
            updated = 0
            wp_cat_ids = []
            
            for wp_cat in all_wp_categories:
                wp_cat_name = wp_cat.get('name', '').strip()
                wp_cat_slug = wp_cat.get('slug', '')
                wp_cat_id = wp_cat.get('id')
                
                if not wp_cat_name:
                    continue
                
                wp_cat_ids.append(wp_cat_id)
                
                # Check if category already exists for this main site
                existing = await db.categories.find_one({
                    "main_site_id": main_site_id,
                    "$or": [
                        {"wp_category_id": wp_cat_id},
                        {"name": {"$regex": f"^{wp_cat_name}$", "$options": "i"}}
                    ]
                })
                
                if existing:
                    # Update existing category with latest WordPress data
                    await db.categories.update_one(
                        {"id": existing["id"]},
                        {"$set": {
                            "name": wp_cat_name,
                            "slug": wp_cat_slug,
                            "wp_category_id": wp_cat_id,
                            "wp_category_slug": wp_cat_slug,
                            "updated_at": now
                        }}
                    )
                    updated += 1
                else:
                    # Create new category
                    new_category = {
                        "id": str(uuid.uuid4()),
                        "name": wp_cat_name,
                        "slug": wp_cat_slug,
                        "main_site_id": main_site_id,
                        "team_id": current_user.get('team_id'),
                        "wp_category_id": wp_cat_id,
                        "wp_category_slug": wp_cat_slug,
                        "created_by": current_user['id'],
                        "created_at": now,
                        "updated_at": now
                    }
                    await db.categories.insert_one(new_category)
                    created += 1
                
                synced += 1
            
            # Remove categories that no longer exist in WordPress
            removed = 0
            if wp_cat_ids:
                result = await db.categories.delete_many({
                    "main_site_id": main_site_id,
                    "wp_category_id": {"$exists": True, "$nin": wp_cat_ids}
                })
                removed = result.deleted_count
            
            return {
                "success": True,
                "message": f"Synced {synced} categories from WordPress ({created} new, {updated} updated, {removed} removed)",
                "synced": synced,
                "created": created,
                "updated": updated,
                "removed": removed,
                "wp_categories_found": len(all_wp_categories)
            }
            
    except httpx.TimeoutException:
        raise HTTPException(status_code=408, detail="WordPress connection timed out")
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to sync categories: {str(e)}")



@wordpress_router.post("/sites/{site_id}/import-posts")
async def import_wordpress_posts(
    site_id: str,
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Import published and scheduled posts from a WordPress site into Clara content library."""
    effective_role = await get_effective_role(request, current_user)
    if effective_role != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"id": site_id, "main_site_id": main_site_id}
    else:
        query = {"id": site_id, "team_id": current_user.get('team_id')}
    
    site = await db.wordpress_sites.find_one(query)
    if not site:
        raise HTTPException(status_code=404, detail="WordPress site not found")
    
    now = datetime.now(timezone.utc).isoformat()
    
    try:
        async with httpx.AsyncClient(timeout=60.0, follow_redirects=True) as client:
            auth_string = f"{site['username']}:{dec_field(site['app_password'])}"
            auth_bytes = base64.b64encode(auth_string.encode()).decode()
            headers = {
                "Authorization": f"Basic {auth_bytes}",
                "Accept": "application/json"
            }
            
            # Fetch published + scheduled posts (paginate)
            all_posts = []
            for wp_status in ['publish', 'future']:
                page = 1
                while True:
                    response = await client.get(
                        f"{site['wp_base_url']}/wp-json/wp/v2/posts",
                        headers=headers,
                        params={
                            "per_page": 100,
                            "page": page,
                            "status": wp_status,
                            "_embed": "wp:featuredmedia,wp:term",
                        }
                    )
                    
                    if response.status_code == 400:
                        break  # No more pages
                    if response.status_code != 200:
                        wp_audit_logger.warning(f"Failed to fetch {wp_status} posts from {site['name']}: {response.status_code}")
                        break
                    
                    posts = response.json()
                    if not posts:
                        break
                    
                    all_posts.extend(posts)
                    
                    total_pages = int(response.headers.get('X-WP-TotalPages', 1))
                    if page >= total_pages:
                        break
                    page += 1
            
            if not all_posts:
                return {
                    "success": True,
                    "message": "No posts found to import",
                    "imported": 0,
                    "updated": 0,
                    "skipped": 0
                }
            
            # Fetch WP categories for mapping
            wp_categories = {}
            cat_resp = await client.get(
                f"{site['wp_base_url']}/wp-json/wp/v2/categories",
                headers=headers,
                params={"per_page": 100}
            )
            if cat_resp.status_code == 200:
                for cat in cat_resp.json():
                    wp_categories[cat['id']] = cat['name']
            
            imported = 0
            updated = 0
            skipped = 0
            
            for post in all_posts:
                wp_post_id = post.get('id')
                title = post.get('title', {}).get('rendered', 'Untitled')
                # Clean HTML entities from title
                import html as html_module
                title = html_module.unescape(title)
                
                body = post.get('content', {}).get('rendered', '')
                excerpt_raw = post.get('excerpt', {}).get('rendered', '')
                excerpt = html_module.unescape(excerpt_raw).replace('<p>', '').replace('</p>', '').strip()
                
                wp_date = post.get('date', '')
                wp_status_str = post.get('status', 'publish')
                wp_link = post.get('link', '')
                wp_categories_ids = post.get('categories', [])
                
                # Get featured image URL from embedded data
                featured_image_url = None
                embedded = post.get('_embedded', {})
                featured_media = embedded.get('wp:featuredmedia', [])
                if featured_media and len(featured_media) > 0:
                    media_item = featured_media[0]
                    featured_image_url = media_item.get('source_url', '')

                # Get category name
                category_name = ''
                if wp_categories_ids:
                    category_name = wp_categories.get(wp_categories_ids[0], '')
                
                # Check if already imported (by wp_post_id + site_id)
                existing_record = await db.content_item_publishes.find_one({
                    "wp_post_id": wp_post_id,
                    "wordpress_site_id": site_id
                })

                # Mirror the WP featured image to our S3 bucket so Clara owns
                # the asset. Skips when the URL is empty, already mirrored
                # (matching `mirrored_from` on an existing content item), or
                # the download/upload fails — we fall back to the original
                # external URL in those cases.
                mirrored_featured = None
                if featured_image_url:
                    existing_for_reuse = None
                    if existing_record and existing_record.get('content_item_id'):
                        existing_for_reuse = await db.content_items.find_one(
                            {"id": existing_record['content_item_id']},
                            {"_id": 0, "featured_image": 1},
                        )
                    if not existing_for_reuse:
                        existing_for_reuse = await db.content_items.find_one(
                            {
                                "source_url": wp_link,
                                "main_site_id": main_site_id or site.get('main_site_id'),
                            },
                            {"_id": 0, "featured_image": 1},
                        )
                    prior_fi = (existing_for_reuse or {}).get("featured_image") or {}
                    if (
                        isinstance(prior_fi, dict)
                        and prior_fi.get("s3_url")
                        and prior_fi.get("mirrored_from") == featured_image_url
                    ):
                        mirrored_featured = prior_fi
                    else:
                        result = await mirror_url_to_s3(
                            featured_image_url,
                            main_site_id=main_site_id or site.get('main_site_id'),
                            team_id=current_user.get('team_id'),
                            user_id=current_user.get('id'),
                            user_name=current_user.get('name'),
                            folder="imported-wp",
                        )
                        if result:
                            site_name = site.get('name') or 'WordPress'
                            mirrored_featured = {
                                **result,
                                "url": result["s3_url"],
                                "alt_text": title,
                                "photo_credit": (
                                    (prior_fi.get("photo_credit") if isinstance(prior_fi, dict) else None)
                                    or site_name
                                ),
                                "photo_copyright": (
                                    (prior_fi.get("photo_copyright") if isinstance(prior_fi, dict) else None)
                                    or site_name
                                ),
                                "photo_source_url": (
                                    (prior_fi.get("photo_source_url") if isinstance(prior_fi, dict) else None)
                                    or wp_link
                                ),
                                "photo_photographer": (prior_fi.get("photo_photographer") if isinstance(prior_fi, dict) else None),
                                "photo_license": (prior_fi.get("photo_license") if isinstance(prior_fi, dict) else None),
                            }

                if existing_record:
                    # Update existing content item and publish record. If the
                    # content item was hard-deleted from the DB while the
                    # publish record stuck around (orphaned publish), recreate
                    # the content item so the article shows up in the Library
                    # again on re-import.
                    content_id = existing_record.get('content_item_id')
                    existing_content = await db.content_items.find_one(
                        {"id": content_id}, {"_id": 0, "id": 1}
                    )
                    if existing_content:
                        await db.content_items.update_one(
                            {"id": content_id},
                            {"$set": {
                                "title": title,
                                "body": body,
                                "excerpt": excerpt[:500] if excerpt else '',
                                "external_featured_image": featured_image_url,
                                **({"featured_image": mirrored_featured} if mirrored_featured else {}),
                                "updated_at": now,
                                "source_url": wp_link,
                                "source": site.get('name', 'WordPress'),
                                "wp_imported": True,
                                "category_name": category_name,
                                # Clear any stale `deleted_at` so a soft-deleted
                                # item reappears after a fresh sync.
                                "deleted_at": None,
                            }}
                        )
                        # Mongo doesn't let us $unset and $set deleted_at in the
                        # same op above — fix it up here for cleanliness.
                        await db.content_items.update_one(
                            {"id": content_id, "deleted_at": None},
                            {"$unset": {"deleted_at": "", "deleted_by": ""}}
                        )
                    else:
                        # Orphan repair — recreate the content item the publish
                        # record points at, using the same id so nothing else
                        # has to be rewired.
                        await db.content_items.insert_one({
                            "id": content_id,
                            "team_id": current_user.get('team_id'),
                            "main_site_id": main_site_id or site.get('main_site_id'),
                            "title": title,
                            "body": body,
                            "body_text": excerpt,
                            "excerpt": excerpt[:500] if excerpt else '',
                            "type": "article",
                            "source": site.get('name', 'WordPress'),
                            "source_url": wp_link,
                            "external_featured_image": featured_image_url,
                            **({"featured_image": mirrored_featured} if mirrored_featured else {}),
                            "category_name": category_name,
                            "tags": [],
                            "status": "ready",
                            "approval_status": "approved",
                            "created_by": current_user['id'],
                            "created_at": wp_date or now,
                            "updated_at": now,
                            "original_date": wp_date,
                            "wp_imported": True,
                        })
                    await db.content_item_publishes.update_one(
                        {"id": existing_record['id']},
                        {"$set": {
                            "wp_status": wp_status_str,
                            "sync_status": "scheduled" if wp_status_str == 'future' else "synced",
                            "wp_permalink": wp_link,
                            "wp_scheduled_date": wp_date if wp_status_str == 'future' else None,
                            "last_synced_at": now,
                            "updated_at": now,
                        }}
                    )
                    updated += 1
                    continue
                
                # Also check if content with same source_url exists
                existing_content = await db.content_items.find_one({
                    "source_url": wp_link,
                    "main_site_id": main_site_id or site.get('main_site_id')
                })
                
                if existing_content:
                    content_id = existing_content['id']
                    await db.content_items.update_one(
                        {"id": content_id},
                        {"$set": {
                            "title": title,
                            "body": body,
                            "excerpt": excerpt[:500] if excerpt else '',
                            "external_featured_image": featured_image_url,
                            **({"featured_image": mirrored_featured} if mirrored_featured else {}),
                            "updated_at": now,
                            "category_name": category_name,
                            # Refresh the source tag on every re-import so the
                            # Content Library filter dropdown stays in sync
                            # with the actual WordPress site name (e.g. MFY).
                            "source": site.get('name', 'WordPress'),
                            "source_url": wp_link,
                            "wp_imported": True,
                            # Keep the WordPress publish date authoritative on
                            # the Clara side too — the Library sorts by
                            # `created_at` and was collapsing every import to
                            # "today" because we used `now` here.
                            "created_at": wp_date or now,
                            "original_date": wp_date,
                        }}
                    )
                else:
                    # Create new content item
                    content_id = str(uuid.uuid4())
                    content_doc = {
                        "id": content_id,
                        "team_id": current_user.get('team_id'),
                        "main_site_id": main_site_id or site.get('main_site_id'),
                        "title": title,
                        "body": body,
                        "body_text": excerpt,
                        "excerpt": excerpt[:500] if excerpt else '',
                        "type": "article",
                        "source": site.get('name', 'WordPress'),
                        "source_url": wp_link,
                        "external_featured_image": featured_image_url,
                        "category_name": category_name,
                        "tags": [],
                        "status": "ready",
                        "approval_status": "approved",
                        "created_by": current_user['id'],
                        # Use the WordPress publish date so the Library shows
                        # articles in their original chronological order.
                        "created_at": wp_date or now,
                        "updated_at": now,
                        "original_date": wp_date,
                        "wp_imported": True,
                    }
                    await db.content_items.insert_one(content_doc)
                
                # Create publish record in content_item_publishes
                publish_doc = {
                    "id": str(uuid.uuid4()),
                    "content_item_id": content_id,
                    "wordpress_site_id": site_id,
                    "wp_post_id": wp_post_id,
                    "wp_post_type": "post",
                    "wp_status": wp_status_str,
                    "wp_permalink": wp_link,
                    "wp_scheduled_date": wp_date if wp_status_str == 'future' else None,
                    "sync_status": "scheduled" if wp_status_str == 'future' else "synced",
                    "sync_error_message": None,
                    "last_synced_at": now,
                    "created_at": now,
                    "updated_at": now,
                }
                await db.content_item_publishes.insert_one(publish_doc)
                imported += 1
            
            return {
                "success": True,
                "message": f"Imported {imported} new, updated {updated}, from {len(all_posts)} WordPress posts",
                "imported": imported,
                "updated": updated,
                "skipped": skipped,
                "total_wp_posts": len(all_posts),
                "site_name": site.get('name', '')
            }
    
    except httpx.TimeoutException:
        raise HTTPException(status_code=408, detail="WordPress connection timed out")
    except HTTPException:
        raise
    except Exception as e:
        wp_audit_logger.error(f"Import posts failed for site {site_id}: {str(e)}")
        raise HTTPException(status_code=500, detail=f"Failed to import posts: {str(e)}")



@wordpress_router.get("/connection")
async def get_legacy_connection(
    request: Request,
    current_user: dict = Depends(get_current_user)
):
    """Legacy endpoint - returns first active site if exists, with main_site_id isolation."""
    main_site_id = await get_main_site_id_from_header(request)
    
    if main_site_id:
        query = {"main_site_id": main_site_id, "is_active": True}
    else:
        query = {"team_id": current_user.get('team_id'), "is_active": True}
    
    site = await db.wordpress_sites.find_one(query, {"_id": 0, "app_password": 0})
    if site:
        return {
            "id": site["id"],
            "team_id": site["team_id"],
            "wp_base_url": site["wp_base_url"],
            "username": site["username"],
            "default_post_type": site["default_post_type"],
            "default_status": site["default_publish_status"],
            "created_at": site["created_at"],
            "updated_at": site["updated_at"]
        }
    return None


# ============== MULTI-SITE PUBLISH TO WORDPRESS ==============

async def publish_content_to_wordpress(
    content_id: str,
    publish_data: PublishToWordPressRequest,
    current_user: dict,
    request = None
) -> PublishResponse:
    """Publish content item to one or more WordPress sites."""
    from services.main_site_context import get_main_site_id_from_header
    
    # Get main_site_id from header for correct site/content lookup
    main_site_id = None
    team_id = current_user.get('team_id')
    if request:
        main_site_id = await get_main_site_id_from_header(request)
    
    # If we have main_site_id, resolve the team_id from the main site
    if main_site_id:
        main_site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "team_id": 1})
        if main_site and main_site.get('team_id'):
            team_id = main_site['team_id']
    
    # Find content - try with resolved team_id, then fallback without team filter for admins
    content = await db.content_items.find_one(
        {"id": content_id, "team_id": team_id}
    )
    if not content and current_user.get('is_system_admin'):
        content = await db.content_items.find_one({"id": content_id})
    if not content:
        raise HTTPException(status_code=404, detail=f"Content item not found (team: {team_id})")
    
    # Check approval status - content with status "ready" must be approved
    if content.get('status') == 'ready' and content.get('approval_status') != 'approved':
        raise HTTPException(
            status_code=403, 
            detail="Content must be approved by an admin before publishing to WordPress"
        )
    
    results = []
    
    for target in publish_data.targets:
        # Robust site lookup: try multiple strategies (same as test-connection)
        site = None
        if main_site_id:
            site = await db.wordpress_sites.find_one({"id": target.site_id, "main_site_id": main_site_id})
        if not site and team_id:
            site = await db.wordpress_sites.find_one({"id": target.site_id, "team_id": team_id})
        if not site and current_user.get('is_system_admin'):
            site = await db.wordpress_sites.find_one({"id": target.site_id})
        if not site:
            results.append(PublishResult(
                site_id=target.site_id,
                site_name="Unknown",
                success=False,
                message="WordPress site not found"
            ))
            continue
        
        if not site.get('is_active', True):
            results.append(PublishResult(
                site_id=target.site_id,
                site_name=site['name'],
                success=False,
                message="WordPress site is inactive"
            ))
            continue
        
        publish_record = await db.content_item_publishes.find_one({
            "content_item_id": content_id,
            "wordpress_site_id": target.site_id
        })
        
        featured_image = await db.content_item_featured_images.find_one({
            "content_item_id": content_id,
            "wordpress_site_id": target.site_id
        })
        
        # Also check for content-level featured image if no site-specific one
        content_featured_image = content.get("featured_image")
        
        now = datetime.now(timezone.utc).isoformat()
        
        try:
            async with httpx.AsyncClient(timeout=60.0, follow_redirects=True) as client:
                auth_string = f"{site['username']}:{dec_field(site['app_password'])}"
                auth_bytes = base64.b64encode(auth_string.encode()).decode()
                headers = {
                    "Authorization": f"Basic {auth_bytes}",
                    "Content-Type": "application/json"
                }
                
                wp_media_id = None
                
                # ========== GET WORDPRESS CATEGORY ==========
                wp_category_id = None
                
                # Get Clara category info if content has a category
                if content.get('category_id'):
                    clara_category = await db.categories.find_one(
                        {"id": content['category_id']},
                        {"_id": 0}
                    )
                    
                    if clara_category and clara_category.get('name'):
                        category_name = clara_category['name']
                        
                        # Try to find existing WordPress category by name
                        try:
                            cat_response = await client.get(
                                f"{site['wp_base_url']}/wp-json/wp/v2/categories",
                                headers=headers,
                                params={"search": category_name, "per_page": 100}
                            )
                            
                            if cat_response.status_code == 200:
                                wp_categories = cat_response.json()
                                # Find exact match (case-insensitive)
                                for wp_cat in wp_categories:
                                    if wp_cat.get('name', '').lower() == category_name.lower():
                                        wp_category_id = wp_cat.get('id')
                                        break
                                
                                # If not found, create the category
                                if not wp_category_id:
                                    create_cat_response = await client.post(
                                        f"{site['wp_base_url']}/wp-json/wp/v2/categories",
                                        headers=headers,
                                        json={"name": category_name}
                                    )
                                    if create_cat_response.status_code in [200, 201]:
                                        new_cat = create_cat_response.json()
                                        wp_category_id = new_cat.get('id')
                                    else:
                                        logging.warning(f"Could not create WP category '{category_name}': {create_cat_response.text[:100]}")
                        except Exception as cat_error:
                            logging.warning(f"Error handling WordPress category: {cat_error}")
                # ========== END CATEGORY HANDLING ==========
                
                # Try site-specific featured image first, then content-level featured image
                image_to_upload = featured_image or (content_featured_image and {
                    "file_storage_key": content_featured_image.get("file_storage_key"),
                    "s3_url": content_featured_image.get("s3_url"),
                    "file_name": content_featured_image.get("file_name"),
                    "mime_type": content_featured_image.get("mime_type"),
                    "sync_status": None,
                    "wp_media_id": None
                })
                
                if image_to_upload:
                    file_storage_key = image_to_upload.get("file_storage_key", "")
                    s3_url = image_to_upload.get("s3_url")
                    
                    needs_upload = (
                        image_to_upload.get("sync_status") != "synced" or
                        not image_to_upload.get("wp_media_id")
                    )
                    
                    if needs_upload:
                        file_content = None
                        
                        # Try to get file from S3 first
                        if s3_url or (file_storage_key.startswith("content/") or file_storage_key.startswith("featured/")):
                            if is_s3_configured():
                                try:
                                    file_content = await get_file_from_s3(file_storage_key)
                                except Exception as e:
                                    logging.warning(f"Failed to get file from S3: {e}")
                        
                        # Fallback to local file
                        if not file_content:
                            file_path = UPLOADS_DIR / file_storage_key
                            if file_path.exists():
                                async with aiofiles.open(file_path, 'rb') as f:
                                    file_content = await f.read()
                        
                        if file_content:
                            media_headers = {
                                "Authorization": f"Basic {auth_bytes}",
                                "Content-Disposition": f'attachment; filename="{image_to_upload.get("file_name", "image.jpg")}"',
                                "Content-Type": image_to_upload.get("mime_type", "image/jpeg")
                            }
                            
                            media_response = await client.post(
                                f"{site['wp_base_url']}/wp-json/wp/v2/media",
                                headers=media_headers,
                                content=file_content
                            )
                            
                            if media_response.status_code in [200, 201]:
                                media_data = media_response.json()
                                wp_media_id = media_data.get('id')
                                wp_media_url = media_data.get('source_url')

                                # If we have copyright/credit info, push it to WP
                                # as the media caption + alt_text + description.
                                credit = (
                                    image_to_upload.get("photo_credit")
                                    or featured_image and featured_image.get("photo_credit")
                                )
                                copy_holder = (
                                    image_to_upload.get("photo_copyright")
                                    or featured_image and featured_image.get("photo_copyright")
                                )
                                src_url = (
                                    image_to_upload.get("photo_source_url")
                                    or featured_image and featured_image.get("photo_source_url")
                                )
                                if wp_media_id and (credit or copy_holder or src_url):
                                    parts = []
                                    if credit:
                                        parts.append(f"Photo: {credit}")
                                    if copy_holder:
                                        parts.append(f"© {copy_holder}")
                                    caption_text = " — ".join(parts)
                                    try:
                                        await client.post(
                                            f"{site['wp_base_url'].rstrip('/')}/wp-json/wp/v2/media/{wp_media_id}",
                                            headers=headers,
                                            json={
                                                "caption": caption_text,
                                                "alt_text": credit or "",
                                                "description": src_url or caption_text,
                                            },
                                            timeout=15.0,
                                        )
                                    except Exception:
                                        pass

                                # Update sync status if it's a site-specific image
                                if featured_image and featured_image.get("id"):
                                    await db.content_item_featured_images.update_one(
                                        {"id": featured_image["id"]},
                                        {"$set": {
                                            "wp_media_id": wp_media_id,
                                            "wp_media_url": wp_media_url,
                                            "sync_status": "synced",
                                            "sync_error_message": None,
                                            "last_synced_at": now,
                                            "updated_at": now
                                        }}
                                    )
                            else:
                                if featured_image and featured_image.get("id"):
                                    await db.content_item_featured_images.update_one(
                                        {"id": featured_image["id"]},
                                        {"$set": {
                                            "sync_status": "failed",
                                            "sync_error_message": f"Media upload failed: {media_response.status_code}",
                                            "last_synced_at": now,
                                            "updated_at": now
                                        }}
                                    )
                    else:
                        wp_media_id = image_to_upload.get("wp_media_id")
                
                body = content.get('body', '')
                if content.get('type') == 'link' and content.get('external_url'):
                    body = f'<p><a href="{content["external_url"]}" target="_blank">{content["external_url"]}</a></p>\n\n{body}'
                
                # Replace local API URLs with S3 URLs in body content
                import os
                import re
                backend_url = os.environ.get('REACT_APP_BACKEND_URL', '')
                s3_endpoint = os.environ.get('S3_ENDPOINT', '')
                s3_bucket = os.environ.get('S3_BUCKET', '')
                
                if backend_url and s3_endpoint and s3_bucket:
                    # Replace editor file URLs with S3 URLs
                    body = re.sub(
                        rf'{re.escape(backend_url)}/api/uploads/editor-files/editor/([^"\'>\s]+)',
                        f'{s3_endpoint}/{s3_bucket}/editor/\\1',
                        body
                    )
                    # Also handle relative URLs
                    body = re.sub(
                        r'/api/uploads/editor-files/editor/([^"\'>\s]+)',
                        f'{s3_endpoint}/{s3_bucket}/editor/\\1',
                        body
                    )
                
                wp_data = {
                    "title": content['title'],
                    "content": body,
                    "status": target.wp_status,
                }
                
                # Only set post format if the WP site has a preferred format configured
                site_post_format = site.get('post_format')
                if site_post_format and site_post_format != 'standard':
                    wp_data["format"] = site_post_format
                
                # Add category if found
                if wp_category_id:
                    wp_data["categories"] = [wp_category_id]
                
                # Handle scheduled publishing
                if target.wp_status == "future" and target.scheduled_date:
                    wp_data["status"] = "future"
                    wp_data["date"] = target.scheduled_date
                
                if content.get('excerpt'):
                    wp_data["excerpt"] = content['excerpt']
                
                if wp_media_id:
                    wp_data["featured_media"] = wp_media_id
                
                endpoint = f"{site['wp_base_url']}/wp-json/wp/v2/{target.post_type}s"
                
                wp_post_id = publish_record.get('wp_post_id') if publish_record else None
                
                if wp_post_id:
                    response = await client.post(
                        f"{endpoint}/{wp_post_id}",
                        headers=headers,
                        json=wp_data
                    )
                else:
                    response = await client.post(
                        endpoint,
                        headers=headers,
                        json=wp_data
                    )
                
                if response.status_code in [200, 201]:
                    wp_response = response.json()
                    
                    # Determine if it's scheduled
                    is_scheduled = wp_response.get('status') == 'future'
                    scheduled_date = wp_response.get('date') if is_scheduled else None
                    
                    publish_doc = {
                        "content_item_id": content_id,
                        "wordpress_site_id": target.site_id,
                        "wp_post_id": wp_response.get('id'),
                        "wp_post_type": target.post_type,
                        "wp_status": wp_response.get('status'),
                        "wp_permalink": wp_response.get('link'),
                        "wp_scheduled_date": scheduled_date,
                        "sync_status": "scheduled" if is_scheduled else "synced",
                        "sync_error_message": None,
                        "last_synced_at": now,
                        "updated_at": now
                    }
                    
                    if publish_record:
                        await db.content_item_publishes.update_one(
                            {"id": publish_record['id']},
                            {"$set": publish_doc}
                        )
                    else:
                        publish_doc["id"] = str(uuid.uuid4())
                        publish_doc["created_at"] = now
                        await db.content_item_publishes.insert_one(publish_doc)
                    
                    # Create message based on status
                    if is_scheduled:
                        message = f"Scheduled for {scheduled_date}"
                    else:
                        message = "Published successfully"
                    
                    results.append(PublishResult(
                        site_id=target.site_id,
                        site_name=site['name'],
                        success=True,
                        message=message,
                        wp_post_id=wp_response.get('id'),
                        wp_permalink=wp_response.get('link'),
                        scheduled_date=scheduled_date
                    ))
                else:
                    # Parse the actual WordPress error for a clearer message
                    try:
                        wp_error = response.json()
                        wp_error_msg = wp_error.get('message', response.text[:200])
                        wp_error_code = wp_error.get('code', '')
                        error_msg = f"{wp_error_msg} (code: {wp_error_code})" if wp_error_code else wp_error_msg
                    except Exception:
                        error_msg = response.text[:200]
                    
                    full_error = f"HTTP {response.status_code}: {error_msg}"
                    logging.error(f"WordPress publish failed for {site['name']}: {full_error} | URL: {endpoint}")
                    
                    publish_doc = {
                        "content_item_id": content_id,
                        "wordpress_site_id": target.site_id,
                        "wp_post_type": target.post_type,
                        "wp_status": target.wp_status,
                        "sync_status": "failed",
                        "sync_error_message": full_error,
                        "last_synced_at": now,
                        "updated_at": now
                    }
                    
                    if publish_record:
                        await db.content_item_publishes.update_one(
                            {"id": publish_record['id']},
                            {"$set": publish_doc}
                        )
                    else:
                        publish_doc["id"] = str(uuid.uuid4())
                        publish_doc["created_at"] = now
                        publish_doc["wp_post_id"] = None
                        publish_doc["wp_permalink"] = None
                        await db.content_item_publishes.insert_one(publish_doc)
                    
                    results.append(PublishResult(
                        site_id=target.site_id,
                        site_name=site['name'],
                        success=False,
                        message=full_error
                    ))
                    
        except Exception as e:
            publish_doc = {
                "content_item_id": content_id,
                "wordpress_site_id": target.site_id,
                "wp_post_type": target.post_type,
                "wp_status": target.wp_status,
                "sync_status": "failed",
                "sync_error_message": str(e),
                "last_synced_at": now,
                "updated_at": now
            }
            
            if publish_record:
                await db.content_item_publishes.update_one(
                    {"id": publish_record['id']},
                    {"$set": publish_doc}
                )
            else:
                publish_doc["id"] = str(uuid.uuid4())
                publish_doc["created_at"] = now
                publish_doc["wp_post_id"] = None
                publish_doc["wp_permalink"] = None
                await db.content_item_publishes.insert_one(publish_doc)
            
            results.append(PublishResult(
                site_id=target.site_id,
                site_name=site['name'],
                success=False,
                message=str(e)
            ))
    
    # Log successful publishes to activity log
    successful = [r for r in results if r.success]
    if successful:
        await log_action(
            action=f"Published to WordPress: {content.get('title', 'Unknown')}",
            category="content",
            user_id=current_user['id'],
            user_name=current_user.get('name'),
            user_email=current_user.get('email'),
            team_id=current_user.get('team_id'),
            ip_address="system",
            target_type="content_item",
            target_id=content_id,
            target_name=content.get('title'),
            details={
                "sites": [r.site_name for r in successful],
                "wp_status": [r.message for r in successful]
            }
        )

    return PublishResponse(results=results)
