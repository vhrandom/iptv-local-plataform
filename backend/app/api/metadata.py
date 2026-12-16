from fastapi import APIRouter, HTTPException

from ..core.config import settings
from ..services import tmdb
from .channels import channel_cache

router = APIRouter(prefix="/api/v1", tags=["metadata"])


@router.get("/metadata")
async def movie_metadata(channel_id: str):
    channels = await channel_cache.get()
    channel = next((item for item in channels if item.get("id") == channel_id), None)
    if not channel:
        raise HTTPException(404, "Canal no encontrado.")
    if channel.get("type") != "vod":
        raise HTTPException(400, "La ficha de TMDB solo está disponible para películas.")

    cached = tmdb.read_cache(channel_id)
    if cached is not None:
        return cached

    if not settings.TMDB_API_KEY:
        raise HTTPException(
            503,
            "Configura TMDB_API_KEY en el servidor para ver sinopsis y reparto.",
        )

    title, year = tmdb.extract_title_year(channel.get("name", ""))
    if not title:
        raise HTTPException(400, "La película no tiene un título para buscar en TMDB.")

    try:
        data = await tmdb.fetch_movie(title, year)
    except tmdb.TMDBError as exc:
        raise HTTPException(502, str(exc)) from exc

    data["channel_id"] = channel_id
    data["query_title"] = title
    data["query_year"] = year or ""
    tmdb.write_cache(channel_id, data)
    return data
