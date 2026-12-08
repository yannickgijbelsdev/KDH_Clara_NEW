"""Working on an article together: who is on it, what still has to happen, who is in it now."""
import uuid
from datetime import datetime, timedelta, timezone
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from database import db
from services.avatars import avatar_url_of
from services.auth import get_current_user
from services.inbox import notify
from services.main_site_context import get_main_site_id_from_header

collab_router = APIRouter(prefix="/content/{content_id}/collab", tags=["Article collaboration"])

PRESENCE_TTL = timedelta(seconds=45)


def _now() -> datetime:
    return datetime.now(timezone.utc)


async def _article(content_id: str, request: Request, user: dict) -> dict:
    main_site_id = await get_main_site_id_from_header(request)
    q = {"id": content_id}
    if main_site_id:
        q["main_site_id"] = main_site_id
    elif user.get("team_id"):
        q["team_id"] = user["team_id"]
    item = await db.content_items.find_one(q, {"_id": 0, "id": 1, "title": 1, "main_site_id": 1, "created_by": 1, "collaborators": 1})
    if not item:
        raise HTTPException(status_code=404, detail="Content item not found")
    return item


async def _members(main_site_id: Optional[str], ids: List[str]) -> dict:
    """Only people of this site (or network admins) can be tagged."""
    ids = [i for i in dict.fromkeys(ids) if i]
    if not ids:
        return {}
    users = {u["id"]: u async for u in db.users.find({"id": {"$in": ids}}, {"_id": 0, "id": 1, "name": 1, "avatar": 1, "avatar_url": 1, "is_network_admin": 1})}
    if main_site_id:
        on_site = {r["user_id"] async for r in db.main_site_users.find({"main_site_id": main_site_id, "user_id": {"$in": ids}}, {"_id": 0, "user_id": 1})}
        users = {k: v for k, v in users.items() if k in on_site or v.get("is_network_admin")}
    return users


def _person(u: dict) -> dict:
    return {"id": u["id"], "name": u.get("name"), "avatar_url": avatar_url_of(u)}


@collab_router.get("")
async def get_collab(content_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    item = await _article(content_id, request, current_user)
    ids = list(dict.fromkeys([item.get("created_by")] + (item.get("collaborators") or [])))
    people = await _members(None, ids)
    todos = await db.article_todos.find({"content_id": content_id}, {"_id": 0}).sort("created_at", 1).to_list(200)
    cutoff = _now().isoformat()
    here = await db.article_presence.find({"content_id": content_id, "until": {"$gt": cutoff}}, {"_id": 0}).to_list(50)
    return {
        "owner_id": item.get("created_by"),
        "collaborators": [_person(people[i]) for i in ids if i in people],
        "todos": todos,
        "here": [{"id": p["user_id"], "name": p.get("name"), "avatar_url": p.get("avatar_url"), "editing": p.get("editing", False)}
                 for p in here if p["user_id"] != current_user["id"]],
    }


class AddPeople(BaseModel):
    user_ids: List[str] = Field(..., min_length=1, max_length=30)
    message: Optional[str] = Field(None, max_length=500)


@collab_router.post("/collaborators")
async def add_collaborators(content_id: str, body: AddPeople, request: Request, current_user: dict = Depends(get_current_user)):
    item = await _article(content_id, request, current_user)
    people = await _members(item.get("main_site_id"), body.user_ids)
    if not people:
        raise HTTPException(status_code=400, detail="These people don't have access to this site")
    current = item.get("collaborators") or []
    new = [i for i in people if i not in current and i != item.get("created_by")]
    await db.content_items.update_one({"id": content_id}, {"$set": {"collaborators": current + new}})
    if new:
        note = (body.message or "").strip()
        await notify(new, "mention", f"{current_user.get('name', 'Someone')} added you to “{item.get('title') or 'an article'}”",
                     note or "You can now help work on this article.", link=f"/content/{content_id}",
                     main_site_id=item.get("main_site_id"), actor=current_user)
    return await get_collab(content_id, request, current_user)


@collab_router.delete("/collaborators/{user_id}")
async def remove_collaborator(content_id: str, user_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    item = await _article(content_id, request, current_user)
    await db.content_items.update_one({"id": content_id}, {"$set": {"collaborators": [i for i in (item.get("collaborators") or []) if i != user_id]}})
    return await get_collab(content_id, request, current_user)


class TodoIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=300)
    assignee_id: Optional[str] = None
    due: Optional[str] = Field(None, max_length=10)  # YYYY-MM-DD


class TodoPatch(BaseModel):
    text: Optional[str] = Field(None, min_length=1, max_length=300)
    assignee_id: Optional[str] = None
    due: Optional[str] = Field(None, max_length=10)
    done: Optional[bool] = None


async def _todo_notice(item: dict, todo: dict, actor: dict):
    await notify([todo["assignee_id"]], "mention", f"To do on “{item.get('title') or 'an article'}”",
                 todo["text"] + (f" · before {todo['due']}" if todo.get("due") else ""),
                 link=f"/content/{item['id']}", main_site_id=item.get("main_site_id"), actor=actor)


@collab_router.post("/todos")
async def add_todo(content_id: str, body: TodoIn, request: Request, current_user: dict = Depends(get_current_user)):
    item = await _article(content_id, request, current_user)
    assignee = None
    if body.assignee_id:
        people = await _members(item.get("main_site_id"), [body.assignee_id])
        assignee = people.get(body.assignee_id)
        if not assignee:
            raise HTTPException(status_code=400, detail="This person doesn't have access to this site")
    todo = {
        "id": str(uuid.uuid4()), "content_id": content_id, "text": body.text.strip(),
        "assignee_id": assignee["id"] if assignee else None, "assignee_name": assignee.get("name") if assignee else None,
        "assignee_avatar": avatar_url_of(assignee) if assignee else None, "due": body.due,
        "done": False, "created_by": current_user["id"], "created_by_name": current_user.get("name"),
        "created_at": _now().isoformat(), "main_site_id": item.get("main_site_id"),
    }
    await db.article_todos.insert_one(dict(todo))
    if assignee:
        # Whoever gets a task on the article is on the article.
        if assignee["id"] != item.get("created_by") and assignee["id"] not in (item.get("collaborators") or []):
            await db.content_items.update_one({"id": content_id}, {"$addToSet": {"collaborators": assignee["id"]}})
        await _todo_notice(item, todo, current_user)
    return todo


@collab_router.put("/todos/{todo_id}")
async def update_todo(content_id: str, todo_id: str, body: TodoPatch, request: Request, current_user: dict = Depends(get_current_user)):
    item = await _article(content_id, request, current_user)
    todo = await db.article_todos.find_one({"id": todo_id, "content_id": content_id}, {"_id": 0})
    if not todo:
        raise HTTPException(status_code=404, detail="To-do not found")
    upd = {}
    fields = body.model_fields_set
    if body.text is not None:
        upd["text"] = body.text.strip()
    if "due" in fields:
        upd["due"] = body.due
    if "assignee_id" in fields:
        if body.assignee_id:
            people = await _members(item.get("main_site_id"), [body.assignee_id])
            a = people.get(body.assignee_id)
            if not a:
                raise HTTPException(status_code=400, detail="This person doesn't have access to this site")
            upd.update(assignee_id=a["id"], assignee_name=a.get("name"), assignee_avatar=avatar_url_of(a))
        else:
            upd.update(assignee_id=None, assignee_name=None, assignee_avatar=None)
    if body.done is not None:
        upd["done"] = body.done
        upd["done_by"] = current_user["id"] if body.done else None
        upd["done_at"] = _now().isoformat() if body.done else None
    if not upd:
        raise HTTPException(status_code=400, detail="Nothing to change")
    await db.article_todos.update_one({"id": todo_id}, {"$set": upd})
    fresh = await db.article_todos.find_one({"id": todo_id}, {"_id": 0})
    if upd.get("assignee_id") and upd["assignee_id"] != todo.get("assignee_id"):
        await _todo_notice(item, fresh, current_user)
    if body.done and not todo.get("done") and todo.get("created_by") != current_user["id"]:
        await notify([todo["created_by"]], "mention", f"Done on “{item.get('title') or 'an article'}”", todo["text"],
                     link=f"/content/{content_id}", main_site_id=item.get("main_site_id"), actor=current_user, severity="success")
    return fresh


@collab_router.delete("/todos/{todo_id}")
async def delete_todo(content_id: str, todo_id: str, request: Request, current_user: dict = Depends(get_current_user)):
    await _article(content_id, request, current_user)
    res = await db.article_todos.delete_one({"id": todo_id, "content_id": content_id})
    if not res.deleted_count:
        raise HTTPException(status_code=404, detail="To-do not found")
    return {"ok": True}


class Presence(BaseModel):
    editing: bool = False


@collab_router.post("/presence")
async def heartbeat(content_id: str, body: Presence, request: Request, current_user: dict = Depends(get_current_user)):
    """Called every ~20 s while someone has the article open."""
    await _article(content_id, request, current_user)
    await db.article_presence.update_one(
        {"content_id": content_id, "user_id": current_user["id"]},
        {"$set": {"content_id": content_id, "user_id": current_user["id"], "name": current_user.get("name"),
                  "avatar_url": avatar_url_of(current_user), "editing": body.editing,
                  "until": (_now() + PRESENCE_TTL).isoformat()}},
        upsert=True)
    cutoff = _now().isoformat()
    here = await db.article_presence.find({"content_id": content_id, "until": {"$gt": cutoff}, "user_id": {"$ne": current_user["id"]}}, {"_id": 0}).to_list(50)
    return {"here": [{"id": p["user_id"], "name": p.get("name"), "avatar_url": p.get("avatar_url"), "editing": p.get("editing", False)} for p in here]}


@collab_router.delete("/presence")
async def leave(content_id: str, current_user: dict = Depends(get_current_user)):
    await db.article_presence.delete_one({"content_id": content_id, "user_id": current_user["id"]})
    return {"ok": True}
