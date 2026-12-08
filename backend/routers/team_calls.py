"""REST side of internal team calls: ICE servers and call history."""
from fastapi import APIRouter, Depends, HTTPException, Request

from services import team_calls
from services.auth import get_current_user
from services.main_site_context import get_main_site_id_from_header

team_calls_router = APIRouter(prefix="/team-calls", tags=["Team calls"])


@team_calls_router.get("/ice")
async def get_ice_servers(current_user: dict = Depends(get_current_user)):
    return {"ice_servers": team_calls.ice_servers(), "ring_seconds": team_calls.RING_SECONDS, "max_participants": team_calls.MAX_PARTICIPANTS}


@team_calls_router.get("/history")
async def get_history(request: Request, current_user: dict = Depends(get_current_user)):
    main_site_id = await get_main_site_id_from_header(request)
    if not main_site_id:
        raise HTTPException(status_code=400, detail="Open a site first")
    if not await team_calls.can_use_site(current_user, main_site_id):
        raise HTTPException(status_code=403, detail="No access to this site")
    return {"calls": await team_calls.history(current_user["id"], main_site_id)}


@team_calls_router.get("/availability")
async def get_availability(user_ids: str = "", current_user: dict = Depends(get_current_user)):
    """online / away / dnd / offline per colleague, for the call buttons."""
    ids = [u for u in user_ids.split(",") if u][:20]
    detail = await team_calls.availability_details(ids, current_user["id"])
    return {
        "status": {u: d["status"] for u, d in detail.items()},
        "since": {u: d.get("since") for u, d in detail.items()},
        "callable": {u: d.get("callable", False) for u, d in detail.items()},
    }
