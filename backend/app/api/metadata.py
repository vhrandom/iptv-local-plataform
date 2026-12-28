import asyncio

from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from ..core.config import settings
from ..services import tmdb
from .channels import channel_cache

router = APIRouter(prefix="/api/v1", tags=["metadata"])

# La precarga de Inicio pide la siguiente fila de una vez; se acota el lote
# para no saturar TMDB ni la memoria de dispositivos modestos.
MAX_BATCH_MOVIES = 24
MAX_BATCH_SERIES = 24
MAX_BATCH_TOTAL = 32
BATCH_CONCURRENCY = 3


class MetadataBatchIn(BaseModel):
    movies: list[str] = Field(default_factory=list)
    series: list[str] = Field(default_factory=list)


def _clean_batch_values(values: list[str], limit: int, field_label: str) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for raw in values or []:
        value = str(raw or "").strip()
        if not value or value in seen:
            continue
        seen.add(value)
        cleaned.append(value)
    if len(cleaned) > limit:
        raise HTTPException(400, f"El lote supera el máximo de {limit} {field_label}.")
    return cleaned


@router.get("/search/expand")
async def search_expand(q: str = Query(..., min_length=2)):
    clean_q = q.strip()
    if len(clean_q) < 2:
        raise HTTPException(400, "La consulta debe tener al menos 2 caracteres.")
    terms = await tmdb.expand_search_terms(clean_q)
    return {"query": clean_q, "terms": terms}


async def _series_metadata_data(title: str, year: str | None = None) -> dict:
    clean_title, extracted_year = tmdb.extract_title_year(title)
    clean_year = year or extracted_year
    if not clean_title:
        raise HTTPException(400, "La serie no tiene un título para buscar en TMDB.")

    cache_key = tmdb.series_cache_key(clean_title, clean_year)
    cached = tmdb.read_cache(cache_key)
    if cached is not None:
        return cached

    if not settings.TMDB_API_KEY:
        raise HTTPException(503, "Configura TMDB_API_KEY en el servidor para ver imágenes de series.")

    try:
        data = await tmdb.fetch_series(clean_title, clean_year)
    except tmdb.TMDBError as exc:
        raise HTTPException(502, str(exc)) from exc

    data["query_title"] = clean_title
    data["query_year"] = clean_year or ""
    tmdb.write_cache(cache_key, data)
    return data


async def _movie_metadata_data(channel_id: str, channels: list[dict]) -> dict:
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


@router.get("/series/metadata")
async def series_metadata(title: str, year: str | None = None):
    return await _series_metadata_data(title, year)


@router.get("/metadata")
async def movie_metadata(channel_id: str):
    channels = await channel_cache.get()
    return await _movie_metadata_data(channel_id, channels)


@router.post("/metadata/batch")
async def metadata_batch(body: MetadataBatchIn):
    movies = _clean_batch_values(body.movies, MAX_BATCH_MOVIES, "películas")
    series = _clean_batch_values(body.series, MAX_BATCH_SERIES, "series")
    if len(movies) + len(series) > MAX_BATCH_TOTAL:
        raise HTTPException(400, f"El lote supera el máximo de {MAX_BATCH_TOTAL} títulos.")
    if not movies and not series:
        return {"movies": {}, "series": {}}

    channels = await channel_cache.get() if movies else []
    semaphore = asyncio.Semaphore(BATCH_CONCURRENCY)

    async def safe_movie(channel_id: str) -> dict:
        try:
            return await _movie_metadata_data(channel_id, channels)
        except HTTPException as exc:
            return {"available": False, "message": str(exc.detail)}

    async def safe_series(title: str) -> dict:
        try:
            return await _series_metadata_data(title)
        except HTTPException as exc:
            return {"available": False, "message": str(exc.detail)}

    async def guarded(coro):
        async with semaphore:
            return await coro

    movie_results, series_results = await asyncio.gather(
        asyncio.gather(*(guarded(safe_movie(channel_id)) for channel_id in movies)),
        asyncio.gather(*(guarded(safe_series(title)) for title in series)),
    )
    return {
        "movies": dict(zip(movies, movie_results)),
        "series": dict(zip(series, series_results)),
    }
