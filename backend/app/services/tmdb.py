import json
import re
import time
import unicodedata
from datetime import date

import httpx

from ..core.config import settings
from ..core.db import conn

TMDB_BASE = "https://api.themoviedb.org/3"
IMAGE_BASE = "https://image.tmdb.org/t/p"
NOT_FOUND_TTL = 86400


class TMDBError(Exception):
    """Error controlado al consultar TMDB (sin exponer la API key)."""


def _fold(value: str) -> str:
    text = unicodedata.normalize("NFKD", str(value or "").lower())
    return "".join(char for char in text if not unicodedata.combining(char))


def _normalize_title(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", _fold(value)).strip()


def extract_title_year(name: str) -> tuple[str, str | None]:
    """Separa el año del título de una película de la lista M3U."""
    raw = re.sub(r"\s+", " ", str(name or "")).strip()
    if not raw:
        return "", None

    current_year = date.today().year
    year = None
    title = raw

    # Primero años entre paréntesis/corchetes: "Película (2023)".
    bracketed = list(re.finditer(r"[\(\[\{]\s*((?:19|20)\d{2})\s*[\)\]\}]", raw))
    if bracketed:
        match = bracketed[-1]
        candidate = int(match.group(1))
        if 1900 <= candidate <= current_year + 2:
            year = str(candidate)
            title = f"{raw[:match.start()]} {raw[match.end():]}"

    # Si no había paréntesis, un año al final separado por espacio/punto/guion.
    if not year:
        match = re.search(r"(?:^|[\s._-]+)((?:19|20)\d{2})\s*$", raw)
        if match:
            candidate = int(match.group(1))
            if 1900 <= candidate <= current_year + 2:
                prefix = raw[:match.start()].strip(" -–—|,;:._")
                if prefix:
                    year = str(candidate)
                    title = prefix

    title = re.sub(r"\s+", " ", title).strip(" -–—|,;:._")
    if not title:
        title = raw.strip(" -–—|,;:._")
        year = None
    return title or raw, year


def _image_url(path: str | None, size: str) -> str:
    if not path:
        return ""
    return f"{IMAGE_BASE}/{size}{path}"


def score_result(item: dict, title: str, year: str | None) -> float:
    """Puntúa un resultado de búsqueda de TMDB para elegir el más probable."""
    target = _normalize_title(title)
    names = [
        _normalize_title(item.get("title", "")),
        _normalize_title(item.get("original_title", "")),
    ]
    names = [name for name in names if name]
    score = 0.0
    if target and target in names:
        score += 100
    elif target and any(target in name or name in target for name in names):
        score += 45

    release_year = str(item.get("release_date") or "")[:4]
    if year:
        if release_year == year:
            score += 80
        elif release_year:
            score -= 15
    try:
        popularity = float(item.get("popularity") or 0)
    except (TypeError, ValueError):
        popularity = 0.0
    score += min(popularity, 100.0) / 200.0
    if int(item.get("vote_count") or 0) >= 20:
        score += 2
    return score


def normalize_movie(details: dict, query_title: str, query_year: str | None) -> dict:
    credits = details.get("credits") or {}
    cast = []
    for person in (credits.get("cast") or [])[:12]:
        name = person.get("name") or ""
        if not name:
            continue
        cast.append({
            "id": person.get("id"),
            "name": name,
            "character": person.get("character") or "",
            "profile_url": _image_url(person.get("profile_path"), "w185"),
        })

    directors = []
    for person in credits.get("crew") or []:
        if person.get("job") == "Director" and person.get("name") and person["name"] not in directors:
            directors.append(person["name"])

    release_date = details.get("release_date") or ""
    external_ids = details.get("external_ids") or {}
    try:
        rating = round(float(details.get("vote_average") or 0), 1)
    except (TypeError, ValueError):
        rating = 0.0
    try:
        vote_count = int(details.get("vote_count") or 0)
    except (TypeError, ValueError):
        vote_count = 0

    return {
        "available": True,
        "source": "tmdb",
        "tmdb_id": details.get("id"),
        "imdb_id": external_ids.get("imdb_id") or details.get("imdb_id") or "",
        "title": details.get("title") or query_title,
        "original_title": details.get("original_title") or "",
        "release_date": release_date,
        "year": release_date[:4] if release_date else (query_year or ""),
        "overview": details.get("overview") or "",
        "tagline": details.get("tagline") or "",
        "runtime": details.get("runtime") or None,
        "rating": rating,
        "vote_count": vote_count,
        "genres": [
            genre.get("name")
            for genre in (details.get("genres") or [])
            if genre.get("name")
        ],
        "poster_url": _image_url(details.get("poster_path"), "w500"),
        "backdrop_url": _image_url(details.get("backdrop_path"), "w1280"),
        "cast": cast,
        "directors": directors,
        "homepage": details.get("homepage") or "",
    }


def _uses_bearer_token() -> bool:
    """TMDB v4 usa tokens JWT; la clave v3 clásica viaja como query param."""
    return settings.TMDB_API_KEY.startswith("eyJ")


async def _tmdb_get(client: httpx.AsyncClient, path: str, params: dict) -> dict:
    query = {
        "language": settings.TMDB_LANG,
        **params,
    }
    if not _uses_bearer_token():
        query["api_key"] = settings.TMDB_API_KEY
    response = await client.get(f"{TMDB_BASE}{path}", params=query)
    response.raise_for_status()
    return response.json()


async def fetch_movie(title: str, year: str | None = None) -> dict:
    """Busca una película en TMDB y devuelve su ficha normalizada."""
    if not settings.TMDB_API_KEY:
        raise TMDBError("Configura TMDB_API_KEY en el servidor para ver sinopsis y reparto.")
    if not title.strip():
        raise TMDBError("La película no tiene un título válido para buscar en TMDB.")

    try:
        headers = {"Accept": "application/json"}
        if _uses_bearer_token():
            headers["Authorization"] = f"Bearer {settings.TMDB_API_KEY}"
        async with httpx.AsyncClient(
            timeout=settings.TMDB_TIMEOUT,
            headers=headers,
        ) as client:
            search_params = {"query": title.strip(), "include_adult": "false"}
            if year:
                search_params["year"] = year
            search = await _tmdb_get(client, "/search/movie", search_params)
            results = search.get("results") or []

            # Si el año de la lista no coincide, reintentamos sin filtrarlo.
            if not results and year:
                search_params.pop("year", None)
                search = await _tmdb_get(client, "/search/movie", search_params)
                results = search.get("results") or []

            if not results:
                return {
                    "available": False,
                    "reason": "not_found",
                    "source": "tmdb",
                    "title": title,
                    "year": year or "",
                    "message": "No se encontró esta película en TMDB.",
                }

            best = max(results, key=lambda item: score_result(item, title, year))
            movie_id = best.get("id")
            if not movie_id:
                raise TMDBError("TMDB no devolvió un identificador válido para la película.")

            details = await _tmdb_get(
                client,
                f"/movie/{movie_id}",
                {"append_to_response": "credits,external_ids"},
            )
            return normalize_movie(details, title, year)
    except TMDBError:
        raise
    except httpx.TimeoutException as exc:
        raise TMDBError("Tiempo de espera agotado al consultar TMDB.") from exc
    except httpx.HTTPStatusError as exc:
        status = exc.response.status_code
        if status == 401:
            message = "TMDB rechazó la clave API. Revisa TMDB_API_KEY en el servidor."
        elif status == 429:
            message = "TMDB limitó las peticiones. Inténtalo de nuevo en unos minutos."
        else:
            message = f"TMDB respondió con error HTTP {status}."
        raise TMDBError(message) from exc
    except httpx.HTTPError as exc:
        raise TMDBError("No se pudo conectar con TMDB.") from exc
    except ValueError as exc:
        raise TMDBError("TMDB devolvió una respuesta no válida.") from exc


def read_cache(channel_id: str) -> dict | None:
    with conn() as c:
        row = c.execute(
            "SELECT payload, updated_at FROM metadata_cache WHERE channel_id=?",
            (channel_id,),
        ).fetchone()
    if not row:
        return None
    payload, updated_at = row
    try:
        data = json.loads(payload)
    except (TypeError, ValueError):
        return None
    ttl = settings.TMDB_CACHE_TTL if data.get("available") else min(settings.TMDB_CACHE_TTL, NOT_FOUND_TTL)
    if not isinstance(updated_at, (int, float)) or time.time() - updated_at > ttl:
        return None
    data["cached"] = True
    return data


def write_cache(channel_id: str, data: dict) -> None:
    payload = json.dumps(data, ensure_ascii=False)
    with conn() as c:
        c.execute(
            """INSERT INTO metadata_cache (channel_id, payload, updated_at)
               VALUES (?, ?, ?)
               ON CONFLICT(channel_id) DO UPDATE SET
                 payload=excluded.payload,
                 updated_at=excluded.updated_at""",
            (channel_id, payload, time.time()),
        )


def clear_cache() -> None:
    with conn() as c:
        c.execute("DELETE FROM metadata_cache")
