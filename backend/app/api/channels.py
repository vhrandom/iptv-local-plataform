import asyncio
import hashlib
import json
import logging
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import Response
from pydantic import BaseModel
from ..core.config import ROOT, settings
from ..core.db import conn
from ..services.m3u import parse_m3u
from ..services.source import TTLCache, read_source

router = APIRouter(prefix="/api/v1", tags=["channels"])

VALID_CHANNEL_TYPES = {"live", "vod", "series"}

async def _load():
    sources = [source.strip() for source in settings.M3U_SOURCE.split(";") if source.strip()]
    if not sources:
        clean_playlist = ROOT / "backend" / "data" / "lista_limpia.m3u"
        fallback_playlist = clean_playlist if clean_playlist.is_file() else ROOT / "backend" / "data" / "sample.m3u"
        sources = [str(fallback_playlist)]

    results = await asyncio.gather(*(read_source(source) for source in sources), return_exceptions=True)
    failures = [(source, result) for source, result in zip(sources, results) if isinstance(result, Exception)]
    if failures:
        for source, error in failures:
            logging.getLogger("iptv").error("No se pudo leer la lista M3U %s: %s", source, error)
        details = "; ".join(f"{source}: {error}" for source, error in failures)
        raise HTTPException(502, f"No se pudieron leer todas las listas M3U: {details}")

    channels, seen_ids = [], set()
    for data in results:
        for channel in parse_m3u(data.decode("utf-8", "ignore")):
            if channel["id"] in seen_ids:
                continue
            seen_ids.add(channel["id"])
            channels.append(channel)
    return channels

channel_cache = TTLCache(_load)

_channels_payloads = {}


def _serialized_channels(channels, cache_key="all"):
    """Serializa cada variante del catálogo una sola vez por versión de caché."""
    payload = _channels_payloads.get(cache_key)
    if not payload or payload["ts"] != channel_cache.ts:
        body = json.dumps(channels, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        etag = '"' + hashlib.sha1(body).hexdigest() + '"'
        payload = {"ts": channel_cache.ts, "etag": etag, "body": body}
        _channels_payloads[cache_key] = payload
    return payload


def _serialized_series_compact(channels):
    """Catálogo de series por columnas: evita miles de objetos y campos repetidos.

    El cliente solo crea los capítulos de la serie que abre; así el APK gasta
    menos memoria y tarda menos en arrancar en televisores modestos.
    """
    cache_key = "series:compact"
    payload = _channels_payloads.get(cache_key)
    if payload and payload["ts"] == channel_cache.ts:
        return payload

    groups = {}
    order = []
    for channel in channels:
        if channel.get("type") != "series":
            continue
        title = channel.get("series") or channel.get("name") or "Serie sin título"
        if title not in groups:
            groups[title] = []
            order.append(title)
        groups[title].append(channel)

    series_meta = []
    logos = []
    logo_index = {}
    ids = []
    urls = []
    seasons = []
    episodes = []
    titles = []
    episode_logos = []

    def logo_id(value):
        if not value:
            return -1
        idx = logo_index.get(value)
        if idx is None:
            idx = len(logos)
            logo_index[value] = idx
            logos.append(value)
        return idx

    for title in order:
        items = groups[title]
        start = len(ids)
        season_set = set()
        group_logo = ""
        for item in items:
            logo = item.get("logo") or ""
            if not group_logo and logo:
                group_logo = logo
            season = item.get("season")
            if season is not None:
                season_set.add(season)
            ids.append(item.get("id") or "")
            urls.append(item.get("url") or "")
            seasons.append(season)
            episodes.append(item.get("episode"))
            titles.append(item.get("episode_title") or item.get("name") or "")
            episode_logos.append(logo_id(logo))
        series_meta.append([
            title,
            sorted(season_set),
            logo_id(group_logo),
            start,
            len(items),
        ])

    body = json.dumps({
        "format": "series-v1",
        "series": series_meta,
        "logos": logos,
        "ids": ids,
        "urls": urls,
        "seasons": seasons,
        "episodes": episodes,
        "titles": titles,
        "episode_logos": episode_logos,
    }, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    etag = '"' + hashlib.sha1(body).hexdigest() + '"'
    payload = {"ts": channel_cache.ts, "etag": etag, "body": body}
    _channels_payloads[cache_key] = payload
    return payload


@router.get("/channels")
async def list_channels(
    request: Request,
    channel_type: str | None = Query(None, alias="type"),
    compact: int = Query(0, ge=0, le=1),
):
    channels = await channel_cache.get()
    cache_key = "all"
    if channel_type:
        wanted = {value.strip().lower() for value in channel_type.split(",") if value.strip()}
        invalid = wanted - VALID_CHANNEL_TYPES
        if not wanted or invalid:
            raise HTTPException(400, f"Tipo de canal no válido: {channel_type}")
        cache_key = ",".join(sorted(wanted))
        if wanted != VALID_CHANNEL_TYPES:
            channels = [channel for channel in channels if channel.get("type") in wanted]
        else:
            cache_key = "all"
    if compact and cache_key == "series":
        payload = _serialized_series_compact(channels)
    else:
        payload = _serialized_channels(channels, cache_key)
    headers = {"ETag": payload["etag"], "Cache-Control": "private, no-cache"}
    if request.headers.get("if-none-match") == payload["etag"]:
        return Response(status_code=304, headers=headers)
    return Response(content=payload["body"], media_type="application/json", headers=headers)

@router.post("/refresh")
async def refresh():
    from ..services.tmdb import clear_cache as clear_metadata_cache
    chans = await channel_cache.get(force=True)
    clear_metadata_cache()
    return {"status": "ok", "channels": len(chans)}

class FavIn(BaseModel):
    channel_id: str
    favorite: bool = True

@router.get("/favorites")
def get_favorites():
    with conn() as c:
        return [r[0] for r in c.execute("SELECT channel_id FROM favorites")]

@router.post("/favorites")
def set_favorite(body: FavIn):
    with conn() as c:
        if body.favorite:
            c.execute("INSERT OR IGNORE INTO favorites VALUES (?)", (body.channel_id,))
        else:
            c.execute("DELETE FROM favorites WHERE channel_id=?", (body.channel_id,))
    return {"status": "ok"}
