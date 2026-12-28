import asyncio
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
SEARCH_EXPAND_TTL = 86400
PERSON_LANGUAGE = "es-MX"
_search_expand_cache: dict[str, tuple[float, list[str]]] = {}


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


def _status_message(status: int, not_found: str = "") -> str:
    if status == 401:
        return "TMDB rechazó la clave API. Revisa TMDB_API_KEY en el servidor."
    if status == 429:
        return "TMDB limitó las peticiones. Inténtalo de nuevo en unos minutos."
    if status == 404 and not_found:
        return not_found
    return f"TMDB respondió con error HTTP {status}."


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
    elif release_year.isdigit():
        # Desempate suave a favor del remake/versión más reciente cuando no hay año
        score += (int(release_year) - 1900) * 0.05

    try:
        popularity = float(item.get("popularity") or 0)
    except (TypeError, ValueError):
        popularity = 0.0
    score += min(popularity, 100.0) / 200.0
    if int(item.get("vote_count") or 0) >= 20:
        score += 2
    return score


def score_series_result(item: dict, title: str, year: str | None) -> float:
    """Puntúa un resultado de serie de TMDB para escoger la coincidencia más cercana."""
    target = _normalize_title(title)
    names = [
        _normalize_title(item.get("name", "")),
        _normalize_title(item.get("original_name", "")),
    ]
    names = [name for name in names if name]
    score = 0.0
    if target and target in names:
        score += 100
    elif target and any(target in name or name in target for name in names):
        score += 45

    first_year = str(item.get("first_air_date") or "")[:4]
    if year:
        if first_year == year:
            score += 80
        elif first_year:
            score -= 15
    try:
        score += min(float(item.get("popularity") or 0), 100.0) / 200.0
    except (TypeError, ValueError):
        pass
    if int(item.get("vote_count") or 0) >= 20:
        score += 2
    return score


def normalize_series(details: dict, query_title: str, query_year: str | None) -> dict:
    credits = details.get("credits") or {}
    cast = []
    for person in (credits.get("cast") or [])[:12]:
        name = person.get("name") or ""
        if name:
            cast.append({
                "id": person.get("id"),
                "name": name,
                "character": person.get("character") or "",
                "profile_url": _image_url(person.get("profile_path"), "w185"),
            })

    first_air_date = details.get("first_air_date") or ""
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
        "media_type": "tv",
        "tmdb_id": details.get("id"),
        "title": details.get("name") or query_title,
        "original_title": details.get("original_name") or "",
        "release_date": first_air_date,
        "year": first_air_date[:4] if first_air_date else (query_year or ""),
        "overview": details.get("overview") or "",
        "tagline": details.get("tagline") or "",
        "rating": rating,
        "vote_count": vote_count,
        "genres": [genre.get("name") for genre in (details.get("genres") or []) if genre.get("name")],
        "poster_url": _image_url(details.get("poster_path"), "w500"),
        "backdrop_url": _image_url(details.get("backdrop_path"), "w1280"),
        "cast": cast,
        "creators": [person.get("name") for person in (details.get("created_by") or []) if person.get("name")],
        "number_of_seasons": details.get("number_of_seasons") or 0,
        "number_of_episodes": details.get("number_of_episodes") or 0,
        "episode_run_time": (details.get("episode_run_time") or [None])[0],
        "status": details.get("status") or "",
        "homepage": details.get("homepage") or "",
    }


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


def _tmdb_headers() -> dict[str, str]:
    headers = {"Accept": "application/json"}
    if _uses_bearer_token():
        headers["Authorization"] = f"Bearer {settings.TMDB_API_KEY}"
    return headers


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
                search_params["primary_release_year"] = str(year)
            search = await _tmdb_get(client, "/search/movie", search_params)
            results = search.get("results") or []

            # Si el año de la lista no coincide, reintentamos sin filtrarlo.
            if not results and year:
                search_params.pop("primary_release_year", None)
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


async def fetch_series(title: str, year: str | None = None) -> dict:
    """Busca una serie de TV en TMDB y devuelve sus imágenes y ficha resumida."""
    if not settings.TMDB_API_KEY:
        raise TMDBError("Configura TMDB_API_KEY en el servidor para ver imágenes de series.")
    if not title.strip():
        raise TMDBError("La serie no tiene un título válido para buscar en TMDB.")

    try:
        headers = {"Accept": "application/json"}
        if _uses_bearer_token():
            headers["Authorization"] = f"Bearer {settings.TMDB_API_KEY}"
        async with httpx.AsyncClient(timeout=settings.TMDB_TIMEOUT, headers=headers) as client:
            search_params = {"query": title.strip(), "include_adult": "false"}
            if year:
                search_params["first_air_date_year"] = year
            search = await _tmdb_get(client, "/search/tv", search_params)
            results = search.get("results") or []
            if not results and year:
                search_params.pop("first_air_date_year", None)
                search = await _tmdb_get(client, "/search/tv", search_params)
                results = search.get("results") or []

            if not results:
                return {
                    "available": False,
                    "reason": "not_found",
                    "source": "tmdb",
                    "media_type": "tv",
                    "title": title,
                    "year": year or "",
                    "message": "No se encontró esta serie en TMDB.",
                }

            best = max(results, key=lambda item: score_series_result(item, title, year))
            series_id = best.get("id")
            if not series_id:
                raise TMDBError("TMDB no devolvió un identificador válido para la serie.")
            details = await _tmdb_get(
                client,
                f"/tv/{series_id}",
                {"append_to_response": "credits,external_ids"},
            )
            return normalize_series(details, title, year)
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


async def expand_search_terms(query: str, limit: int = 8) -> list[str]:
    """Consulta /search/multi en es-MX y en-US y devuelve títulos únicos para ampliar búsquedas."""
    clean_query = re.sub(r"\s+", " ", str(query or "")).strip()
    if len(clean_query) < 2 or not settings.TMDB_API_KEY:
        return []

    cache_key = clean_query.lower()
    cached = _search_expand_cache.get(cache_key)
    if cached is not None:
        cached_at, cached_terms = cached
        if time.time() - cached_at < SEARCH_EXPAND_TTL:
            return list(cached_terms)

    try:
        async with httpx.AsyncClient(
            timeout=settings.TMDB_TIMEOUT,
            headers=_tmdb_headers(),
        ) as client:
            responses = await asyncio.gather(
                _tmdb_get(client, "/search/multi", {
                    "query": clean_query,
                    "language": "es-MX",
                    "include_adult": "false",
                }),
                _tmdb_get(client, "/search/multi", {
                    "query": clean_query,
                    "language": "en-US",
                    "include_adult": "false",
                }),
            )
    except (httpx.HTTPError, ValueError):
        return []

    terms: list[str] = []
    seen: set[str] = set()
    for data in responses:
        for item in (data.get("results") or [])[:limit]:
            if item.get("media_type") not in ("movie", "tv"):
                continue
            for field in ("title", "original_title", "name", "original_name"):
                value = re.sub(r"\s+", " ", str(item.get(field) or "")).strip()
                if not value:
                    continue
                folded = value.casefold()
                if folded not in seen:
                    seen.add(folded)
                    terms.append(value)

    _search_expand_cache[cache_key] = (time.time(), terms)
    return list(terms)


def normalize_person(item: dict) -> dict:
    """Ficha mínima de una persona de TMDB para el buscador y la vista de actor."""
    return {
        "id": item.get("id"),
        "name": re.sub(r"\s+", " ", str(item.get("name") or "")).strip(),
        "profile_url": _image_url(item.get("profile_path"), "w300"),
        "known_for_department": item.get("known_for_department") or "",
        "popularity": float(item.get("popularity") or 0),
    }


def _known_for_titles(item: dict) -> list[str]:
    titles: list[str] = []
    for credit in item.get("known_for") or []:
        if credit.get("media_type") not in ("movie", "tv"):
            continue
        title = credit.get("title") or credit.get("name") or ""
        title = re.sub(r"\s+", " ", str(title)).strip()
        if title and title not in titles:
            titles.append(title)
        if len(titles) >= 3:
            break
    return titles


def normalize_person_credit(item: dict) -> dict | None:
    """Normaliza una participación de reparto de combined_credits."""
    media_type = item.get("media_type")
    if media_type not in ("movie", "tv"):
        return None
    is_tv = media_type == "tv"
    title = item.get("name") if is_tv else item.get("title")
    original_title = item.get("original_name") if is_tv else item.get("original_title")
    date_value = item.get("first_air_date") if is_tv else item.get("release_date")
    if not title:
        return None
    try:
        rating = round(float(item.get("vote_average") or 0), 1)
    except (TypeError, ValueError):
        rating = 0.0
    try:
        popularity = float(item.get("popularity") or 0)
    except (TypeError, ValueError):
        popularity = 0.0
    return {
        "media_type": media_type,
        "tmdb_id": item.get("id"),
        "title": re.sub(r"\s+", " ", str(title)).strip(),
        "original_title": re.sub(r"\s+", " ", str(original_title or "")).strip(),
        "year": str(date_value or "")[:4],
        "character": re.sub(r"\s+", " ", str(item.get("character") or "")).strip(),
        "poster_url": _image_url(item.get("poster_path"), "w500"),
        "rating": rating,
        "popularity": popularity,
    }


async def search_person(query: str, limit: int = 8) -> dict:
    """Busca personas en TMDB en es-MX y devuelve perfiles resumidos."""
    if not settings.TMDB_API_KEY:
        raise TMDBError("Configura TMDB_API_KEY en el servidor para buscar actores.")
    clean_query = re.sub(r"\s+", " ", str(query or "")).strip()
    if len(clean_query) < 2:
        raise TMDBError("Escribe al menos 2 letras para buscar un actor.")

    try:
        async with httpx.AsyncClient(
            timeout=settings.TMDB_TIMEOUT,
            headers=_tmdb_headers(),
        ) as client:
            data = await _tmdb_get(client, "/search/person", {
                "query": clean_query,
                "language": PERSON_LANGUAGE,
                "include_adult": "false",
            })
    except httpx.TimeoutException as exc:
        raise TMDBError("Tiempo de espera agotado al consultar TMDB.") from exc
    except httpx.HTTPStatusError as exc:
        raise TMDBError(_status_message(exc.response.status_code)) from exc
    except httpx.HTTPError as exc:
        raise TMDBError("No se pudo conectar con TMDB.") from exc
    except ValueError as exc:
        raise TMDBError("TMDB devolvió una respuesta no válida.") from exc

    results = []
    seen: set[int] = set()
    for item in data.get("results") or []:
        if item.get("adult"):
            continue
        person = normalize_person(item)
        person_id = person.get("id")
        if not person_id or person_id in seen or not person["name"]:
            continue
        seen.add(person_id)
        person["known_for"] = _known_for_titles(item)
        results.append(person)
        if len(results) >= limit:
            break
    return {"available": bool(results), "query": clean_query, "results": results}


async def fetch_person(person_id: int) -> dict:
    """Obtiene la ficha básica de una persona de TMDB."""
    if not settings.TMDB_API_KEY:
        raise TMDBError("Configura TMDB_API_KEY en el servidor para ver actores.")
    try:
        async with httpx.AsyncClient(
            timeout=settings.TMDB_TIMEOUT,
            headers=_tmdb_headers(),
        ) as client:
            details = await _tmdb_get(client, f"/person/{int(person_id)}", {
                "language": PERSON_LANGUAGE,
            })
    except httpx.TimeoutException as exc:
        raise TMDBError("Tiempo de espera agotado al consultar TMDB.") from exc
    except httpx.HTTPStatusError as exc:
        raise TMDBError(_status_message(exc.response.status_code, "No se encontró el actor en TMDB.")) from exc
    except httpx.HTTPError as exc:
        raise TMDBError("No se pudo conectar con TMDB.") from exc
    except ValueError as exc:
        raise TMDBError("TMDB devolvió una respuesta no válida.") from exc

    person = normalize_person(details)
    if not person.get("id") or not person["name"]:
        raise TMDBError("TMDB no devolvió una ficha válida para el actor.")
    person["available"] = True
    person["source"] = "tmdb"
    return person


async def fetch_person_credits(person_id: int) -> dict:
    """Obtiene la filmografía combinada (películas y series) como reparto."""
    if not settings.TMDB_API_KEY:
        raise TMDBError("Configura TMDB_API_KEY en el servidor para ver la filmografía.")
    try:
        async with httpx.AsyncClient(
            timeout=settings.TMDB_TIMEOUT,
            headers=_tmdb_headers(),
        ) as client:
            data = await _tmdb_get(client, f"/person/{int(person_id)}/combined_credits", {
                "language": PERSON_LANGUAGE,
            })
    except httpx.TimeoutException as exc:
        raise TMDBError("Tiempo de espera agotado al consultar TMDB.") from exc
    except httpx.HTTPStatusError as exc:
        raise TMDBError(_status_message(exc.response.status_code, "No se encontró la filmografía del actor.")) from exc
    except httpx.HTTPError as exc:
        raise TMDBError("No se pudo conectar con TMDB.") from exc
    except ValueError as exc:
        raise TMDBError("TMDB devolvió una respuesta no válida.") from exc

    cast = sorted(
        (item for item in (data.get("cast") or []) if item.get("media_type") in ("movie", "tv")),
        key=lambda item: float(item.get("popularity") or 0),
        reverse=True,
    )
    items: list[dict] = []
    seen: set[tuple[str, object]] = set()
    for raw in cast:
        credit = normalize_person_credit(raw)
        if not credit or not credit.get("tmdb_id"):
            continue
        dedupe_key = (credit["media_type"], credit["tmdb_id"])
        if dedupe_key in seen:
            continue
        seen.add(dedupe_key)
        items.append(credit)
    return {"available": True, "source": "tmdb", "items": items}


def person_search_cache_key(query: str) -> str:
    folded = _normalize_title(query) or re.sub(r"\s+", " ", str(query or "").strip().casefold())
    return f"person-search:{folded}"


def person_cache_key(person_id: int) -> str:
    return f"person:{int(person_id)}"


def person_credits_cache_key(person_id: int) -> str:
    return f"person:{int(person_id)}:credits"


def series_cache_key(title: str, year: str | None = None) -> str:
    key = _normalize_title(title)
    return f"series:{key}:{year or ''}"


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
    _search_expand_cache.clear()
    with conn() as c:
        c.execute("DELETE FROM metadata_cache")
