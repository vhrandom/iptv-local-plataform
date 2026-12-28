"""Cruce de la filmografía de TMDB con el catálogo local M3U.

El catálogo local casi nunca trae `tvg-tmdb`, así que se indexa por título
normalizado y año (además de los `tmdb_id` que ya estén en la caché SQLite de
metadatos). Solo se devuelven títulos que existen en la lista y se prefieren
las copias que no son CAM/TS.
"""
import json
import re

from ..core.db import conn
from . import tmdb

BRACKETS = re.compile(r"[\(\[\{][^)\]\}]*[\)\]\}]")
TRAILING_NOISE = re.compile(
    r"(?:\s+|[\s._-]+)(?:cam|camrip|hdts|telesync|ts|telecine|tc|hd|fhd|uhd|"
    r"4k|8k|1080p|720p|480p|hdrip|dvdrip|bluray|blu-ray|brrip|webrip|"
    r"web-dl|webdl|hdtv|hdr|hdr10|hevc|x264|x265|aac|ac3|dts|latino|"
    r"castellano|subtitulado|subtitulada|sub|dual|audio|cast|op\d+)\s*$",
    re.IGNORECASE,
)
LOW_QUALITY = re.compile(r"\b(?:cam|camrip|hdts|telesync|ts|telecine|tc)\b", re.IGNORECASE)

_index_cache: dict = {"channels": None, "index": None}
_tmdb_maps_cache: dict = {"index": None, "signature": None, "movies": {}, "series": {}}


def _normalize(value: str) -> str:
    return tmdb._normalize_title(value)


def title_key_variants(value: str) -> set[str]:
    """Claves normalizadas para casar títulos locales y de TMDB."""
    raw = re.sub(r"\s+", " ", str(value or "")).strip()
    if not raw:
        return set()
    keys: set[str] = set()

    def add(candidate: str) -> None:
        normalized = _normalize(candidate)
        if len(normalized) >= 2:
            keys.add(normalized)

    add(raw)
    extracted, _ = tmdb.extract_title_year(raw)
    add(extracted)
    without_brackets = BRACKETS.sub(" ", raw)
    add(without_brackets)

    # Quita etiquetas de calidad/idioma solo al final ("(2026) CAM", "SUB").
    for candidate in (raw, extracted, without_brackets):
        cleaned = candidate.strip(" -–—|,;:._")
        for _ in range(4):
            next_value = TRAILING_NOISE.sub("", cleaned).strip(" -–—|,;:._")
            if next_value == cleaned:
                break
            cleaned = next_value
            add(cleaned)

    # Series locales como "Nombre de la serie / Mega": se prueba con y sin canal.
    for candidate in (raw, extracted):
        if " / " in candidate:
            first = candidate.split(" / ", 1)[0]
            add(first)
            add(BRACKETS.sub(" ", first))
    return keys


class LocalCatalogIndex:
    def __init__(self, channels: list[dict]):
        self.movie_by_id: dict[str, dict] = {}
        self.movies_by_tmdb: dict[int, dict] = {}
        self.movies_by_key: dict[str, list[dict]] = {}
        self.series_by_title: dict[str, dict] = {}
        self.series_by_tmdb: dict[int, dict] = {}
        self.series_by_key: dict[str, list[dict]] = {}

        for channel in channels or []:
            channel_type = channel.get("type")
            if channel_type == "vod":
                channel_id = channel.get("id")
                if not channel_id:
                    continue
                self.movie_by_id[channel_id] = channel
                title, year = tmdb.extract_title_year(channel.get("name", ""))
                entry = {"channel": channel, "year": year}
                for key in title_key_variants(channel.get("name", "")):
                    self.movies_by_key.setdefault(key, []).append(entry)
                tmdb_id = _int_id(channel.get("tmdb_id"))
                if tmdb_id:
                    self.movies_by_tmdb[tmdb_id] = channel
            elif channel_type == "series":
                title = channel.get("series") or channel.get("name") or ""
                if not title:
                    continue
                entry = self.series_by_title.get(title)
                if entry is None:
                    _, year = tmdb.extract_title_year(title)
                    entry = {
                        "title": title,
                        "year": year,
                        "logo": channel.get("logo") or "",
                    }
                    self.series_by_title[title] = entry
                elif not entry.get("logo") and channel.get("logo"):
                    entry["logo"] = channel["logo"]
                tmdb_id = _int_id(channel.get("tmdb_id"))
                if tmdb_id:
                    self.series_by_tmdb[tmdb_id] = entry

        for title, entry in self.series_by_title.items():
            for key in title_key_variants(title):
                self.series_by_key.setdefault(key, []).append(entry)

    def find_movie(self, credit: dict) -> dict | None:
        return self._find(
            self.movies_by_key,
            credit,
            kind="movie",
        )

    def find_series(self, credit: dict) -> dict | None:
        return self._find(
            self.series_by_key,
            credit,
            kind="series",
        )

    def _find(self, mapping: dict[str, list[dict]], credit: dict, kind: str) -> dict | None:
        titles = [credit.get("title") or "", credit.get("original_title") or ""]
        credit_year = str(credit.get("year") or "").strip()
        candidates: list[tuple[float, dict]] = []
        seen: set[str] = set()
        for title in titles:
            for key in title_key_variants(title):
                for entry in mapping.get(key, []):
                    if kind == "movie":
                        identity = entry["channel"].get("id") or ""
                    else:
                        identity = entry.get("title") or ""
                    if not identity or identity in seen:
                        continue
                    seen.add(identity)
                    local_year = str(entry.get("year") or "").strip()
                    score = 100.0
                    if credit_year and local_year:
                        if credit_year == local_year:
                            score += 60
                        elif credit_year.isdigit() and local_year.isdigit() and abs(int(credit_year) - int(local_year)) <= 1:
                            score += 10
                        else:
                            # Año explícito distinto: evita casar un remake con otra versión.
                            continue
                    else:
                        score -= 5
                    if kind == "movie":
                        name = entry["channel"].get("name", "")
                        if LOW_QUALITY.search(name):
                            score -= 100
                    elif entry.get("logo"):
                        score += 1
                    candidates.append((score, entry))
        if not candidates:
            return None
        candidates.sort(key=lambda item: item[0], reverse=True)
        return candidates[0][1]


def _int_id(value) -> int | None:
    try:
        parsed = int(str(value).strip())
    except (TypeError, ValueError):
        return None
    return parsed if parsed > 0 else None


def get_index(channels: list[dict]) -> LocalCatalogIndex:
    if _index_cache["channels"] is channels and _index_cache["index"] is not None:
        return _index_cache["index"]
    index = LocalCatalogIndex(channels)
    _index_cache["channels"] = channels
    _index_cache["index"] = index
    return index


def _load_tmdb_maps(index: LocalCatalogIndex) -> tuple[dict[int, dict], dict[int, dict]]:
    """Recupera los tmdb_id que ya conoce la caché de metadatos."""
    query = (
        "SELECT channel_id, payload FROM metadata_cache "
        "WHERE channel_id NOT LIKE 'person:%' AND channel_id NOT LIKE 'person-search:%'"
    )
    with conn() as connection:
        signature = connection.execute(
            "SELECT COUNT(*), COALESCE(MAX(updated_at), 0) FROM metadata_cache "
            "WHERE channel_id NOT LIKE 'person:%' AND channel_id NOT LIKE 'person-search:%'"
        ).fetchone()
        if (
            _tmdb_maps_cache["index"] is index
            and _tmdb_maps_cache["signature"] == tuple(signature)
        ):
            return _tmdb_maps_cache["movies"], _tmdb_maps_cache["series"]
        rows = connection.execute(query).fetchall()

    movies: dict[int, dict] = {}
    series: dict[int, dict] = {}
    for cache_key, payload in rows:
        try:
            data = json.loads(payload)
        except (TypeError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        tmdb_id = _int_id(data.get("tmdb_id"))
        if not tmdb_id:
            continue
        if str(cache_key).startswith("series:"):
            title = data.get("query_title") or data.get("title") or ""
            year = data.get("query_year") or data.get("year") or ""
            entry = index.find_series({"title": title, "original_title": "", "year": year})
            if entry:
                series[tmdb_id] = entry
        else:
            channel = index.movie_by_id.get(cache_key)
            if channel:
                movies[tmdb_id] = channel
    _tmdb_maps_cache.update({
        "index": index,
        "signature": tuple(signature),
        "movies": movies,
        "series": series,
    })
    return movies, series


def _movie_item(credit: dict, channel: dict, entry_year: str | None = None) -> dict:
    return {
        "media_type": "movie",
        "tmdb_id": credit.get("tmdb_id"),
        "title": credit.get("title") or channel.get("name") or "Película",
        "year": credit.get("year") or entry_year or "",
        "character": credit.get("character") or "",
        "poster_url": credit.get("poster_url") or "",
        "rating": credit.get("rating") or 0,
        "channel_id": channel.get("id") or "",
        "local_title": channel.get("name") or "",
        "local_logo": channel.get("logo") or "",
        "local_group": channel.get("group") or "",
    }


def _series_item(credit: dict, entry: dict) -> dict:
    return {
        "media_type": "tv",
        "tmdb_id": credit.get("tmdb_id"),
        "title": credit.get("title") or entry.get("title") or "Serie",
        "year": credit.get("year") or entry.get("year") or "",
        "character": credit.get("character") or "",
        "poster_url": credit.get("poster_url") or "",
        "rating": credit.get("rating") or 0,
        "series": entry.get("title") or "",
        "local_title": entry.get("title") or "",
        "local_logo": entry.get("logo") or "",
    }


def match_credits(credits: list[dict], channels: list[dict]) -> dict:
    """Filtra la filmografía y enlaza cada título con el catálogo local."""
    index = get_index(channels)
    cached_movies, cached_series = _load_tmdb_maps(index)
    items: list[dict] = []
    seen_movies: set[str] = set()
    seen_series: set[str] = set()

    for credit in credits or []:
        tmdb_id = _int_id(credit.get("tmdb_id"))
        media_type = credit.get("media_type")
        if not tmdb_id:
            continue
        if media_type == "movie":
            channel = cached_movies.get(tmdb_id) or index.movies_by_tmdb.get(tmdb_id)
            matched_year = None
            if channel is None:
                entry = index.find_movie(credit)
                if entry:
                    channel = entry["channel"]
                    matched_year = entry.get("year")
            if not channel:
                continue
            channel_id = channel.get("id") or ""
            if not channel_id or channel_id in seen_movies:
                continue
            seen_movies.add(channel_id)
            items.append(_movie_item(credit, channel, matched_year))
        elif media_type == "tv":
            entry = cached_series.get(tmdb_id) or index.series_by_tmdb.get(tmdb_id)
            if entry is None:
                entry = index.find_series(credit)
            if not entry:
                continue
            series_title = entry.get("title") or ""
            if not series_title or series_title in seen_series:
                continue
            seen_series.add(series_title)
            items.append(_series_item(credit, entry))

    return {
        "items": items,
        "available_count": len(items),
        "total_credits": len(credits or []),
    }
