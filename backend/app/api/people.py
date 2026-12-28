import asyncio

from fastapi import APIRouter, HTTPException, Query

from ..core.config import settings
from ..services import local_catalog, tmdb
from .channels import channel_cache

router = APIRouter(prefix="/api/v1", tags=["person"])


@router.get("/person/search")
async def person_search(q: str = Query(..., min_length=2)):
    clean_q = " ".join(str(q or "").split())
    if len(clean_q) < 2:
        raise HTTPException(400, "Escribe al menos 2 letras para buscar un actor.")

    cache_key = tmdb.person_search_cache_key(clean_q)
    cached = tmdb.read_cache(cache_key)
    if cached is not None:
        return cached

    if not settings.TMDB_API_KEY:
        raise HTTPException(503, "Configura TMDB_API_KEY en el servidor para buscar actores.")

    try:
        data = await tmdb.search_person(clean_q)
    except tmdb.TMDBError as exc:
        raise HTTPException(502, str(exc)) from exc

    data["query"] = clean_q
    tmdb.write_cache(cache_key, data)
    return data


@router.get("/person/{person_id}/credits")
async def person_credits(person_id: int):
    if person_id <= 0:
        raise HTTPException(400, "Identificador de actor no válido.")

    person_key = tmdb.person_cache_key(person_id)
    credits_key = tmdb.person_credits_cache_key(person_id)
    person = tmdb.read_cache(person_key)
    credits = tmdb.read_cache(credits_key)
    person_cached = person is not None
    credits_cached = credits is not None

    if (person is None or credits is None) and not settings.TMDB_API_KEY:
        raise HTTPException(503, "Configura TMDB_API_KEY en el servidor para ver actores.")

    async def load_person() -> dict:
        if person is not None:
            return person
        data = await tmdb.fetch_person(person_id)
        tmdb.write_cache(person_key, data)
        return data

    async def load_credits() -> dict:
        if credits is not None:
            return credits
        data = await tmdb.fetch_person_credits(person_id)
        tmdb.write_cache(credits_key, data)
        return data

    try:
        person_data, credits_data = await asyncio.gather(load_person(), load_credits())
    except tmdb.TMDBError as exc:
        raise HTTPException(502, str(exc)) from exc

    channels = await channel_cache.get()
    matched = await asyncio.to_thread(
        local_catalog.match_credits,
        credits_data.get("items") or [],
        channels,
    )
    return {
        "available": True,
        "source": "tmdb",
        "id": person_data.get("id") or person_id,
        "name": person_data.get("name") or "",
        "profile_url": person_data.get("profile_url") or "",
        "known_for_department": person_data.get("known_for_department") or "",
        "items": matched["items"],
        "available_count": matched["available_count"],
        "total_credits": matched["total_credits"],
        "cached": person_cached and credits_cached,
    }
