from fastapi import APIRouter, Depends, HTTPException

from app.models import User
from app.schemas import GeocodeRequest, GeocodeResponse
from app.services.auth import get_current_user
from app.services.geocode import geocode_location

router = APIRouter(prefix="/api/geocode", tags=["geocode"])


@router.post("", response_model=GeocodeResponse)
async def geocode(payload: GeocodeRequest, current_user: User = Depends(get_current_user)):
    query = payload.query.strip()
    if not query:
        raise HTTPException(400, "query is required")
    result = await geocode_location(query)
    if not result:
        raise HTTPException(404, "Location not found")
    return result
