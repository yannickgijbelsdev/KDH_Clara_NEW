"""What the site dashboard shows: only what needs the user's attention."""
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request

from database import db
from services.auth import get_current_user
from services.main_site_context import get_main_site_id_from_header

dashboard_router = APIRouter(prefix="/dashboard", tags=["Dashboard"])


@dashboard_router.get("/summary")
async def summary(request: Request, current_user: dict = Depends(get_current_user)):
    from routers.content import _can_approve_content  # avoid a circular import at load time

    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id:
        return {}
    site = await db.main_sites.find_one({"id": main_site_id}, {"_id": 0, "enabled_features": 1, "site_type": 1}) or {}
    features = set(site.get("enabled_features") or [])
    uid = current_user["id"]
    live = {"main_site_id": main_site_id, "deleted_at": {"$in": [None, ""]}}
    out = {}

    if "content_library" in features:
        if await _can_approve_content(request, current_user):
            out["approvals_waiting"] = await db.content_items.count_documents({**live, "approval_status": "pending"})
        out["sent_back"] = await db.content_items.count_documents({**live, "created_by": uid, "approval_status": "rejected"})
        rows = await db.content_items.find(
            {**live, "$or": [{"created_by": uid}, {"updated_by": uid}]},
            {"_id": 0, "id": 1, "title": 1, "status": 1, "approval_status": 1, "updated_at": 1, "type": 1},
        ).sort("updated_at", -1).to_list(4)
        out["recent"] = rows
        out["article_todos"] = await db.article_todos.count_documents({"main_site_id": main_site_id, "assignee_id": uid, "done": False})

    if "task_boards" in features or site.get("site_type") == "task_scheduler":
        boards = {b["id"]: b.get("name") async for b in db.task_boards.find({"main_site_id": main_site_id}, {"_id": 0, "id": 1, "name": 1})}
        done = [c["id"] async for c in db.task_columns.find(
            {"board_id": {"$in": list(boards)}, "name": {"$regex": "^(done|klaar|finished|completed)$", "$options": "i"}}, {"_id": 0, "id": 1})]
        q = {"main_site_id": main_site_id, "assignee_id": uid}
        if done:
            q["column_id"] = {"$nin": done}
        mine = await db.tasks.find(q, {"_id": 0, "id": 1, "title": 1, "deadline": 1, "priority": 1, "board_id": 1}).to_list(200)
        mine.sort(key=lambda t: (not t.get("deadline"), t.get("deadline") or "", {"urgent": 0, "high": 1}.get(t.get("priority"), 2)))
        today = datetime.now(timezone.utc).date().isoformat()
        out["tasks"] = {
            "count": len(mine),
            "overdue": sum(1 for t in mine if t.get("deadline") and t["deadline"][:10] < today),
            "items": [{**t, "board_name": boards.get(t.get("board_id"))} for t in mine[:4]],
        }

    return out
