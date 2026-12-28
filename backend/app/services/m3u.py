import hashlib, re
import unicodedata
from urllib.parse import urlsplit

ATTR = re.compile(r'([\w-]+)="([^"]*)"')
VOD_MARKER = re.compile(r"\b(?:movie|movies|film|films|pelicula|peliculas|cine|vod|serie|series)\b", re.IGNORECASE)
SERIES_MARKER = re.compile(r"\b(?:series?|tv\s*shows?|episodes?|episodios?)\b", re.IGNORECASE)
MOVIE_PATH = re.compile(r"(?:^|/)movie(?:s)?(?:/|$)", re.IGNORECASE)
SERIES_PATH = re.compile(r"(?:^|/)(?:series?|seasons?|episodes?)(?:/|$)", re.IGNORECASE)
EPISODE_CODE = re.compile(r"(?<![A-Z0-9])S(?P<season>\d{1,2})\s*E(?P<episode>\d{1,3})(?!\d)", re.IGNORECASE)
EPISODE_X = re.compile(r"(?<!\w)(?P<season>\d{1,2})\s*[xX]\s*(?P<episode>\d{1,3})(?!\d)")
EPISODE_WORDS = re.compile(
    r"\b(?:season|temporada)\s*(?P<season>\d+)\b.*?"
    r"\b(?:episode|episodio|cap[ií]tulo)\s*(?P<episode>\d+)\b",
    re.IGNORECASE,
)
MOVIE_EXT = {".mp4", ".m4v", ".mkv", ".avi", ".mov", ".mpg", ".mpeg", ".wmv"}
VOD_GROUPS = {"vod", "movie", "movies", "film", "films", "pelicula", "peliculas", "cine", "serie", "series"}
TECHNICAL_TAG = re.compile(
    r"\b(?:\d{3,4}\s*p|4k|8k|uhd|fhd|hd|"
    r"x26[45]|h\.?26[45]|hevc|av1|aac|ac3|dts|"
    r"web[\s._-]?(?:dl|rip)|blu[\s._-]?ray|bluray|brrip|dvdrip|hdtv|"
    r"hdr10?|proper|repack|not\s+24/7|geo[\s-]?blocked)\b",
    re.IGNORECASE,
)
BRACKETED = re.compile(r"\[[^\]]*\]|\([^)]*\)")
SERIES_TYPE_KEYS = (
    "series-title", "serie-title", "tvg-series", "tvg-series-title",
    "series", "series_name", "show-title",
)
GENRE_NAMES = {
    "action": "Acción",
    "adventure": "Aventura",
    "animation": "Animación",
    "children": "Infantil",
    "comedy": "Comedia",
    "crime": "Crimen",
    "documentary": "Documental",
    "drama": "Drama",
    "entertainment": "Entretenimiento",
    "family": "Familiar",
    "fantasy": "Fantasía",
    "history": "Historia",
    "horror": "Terror",
    "kids": "Infantil",
    "mystery": "Misterio",
    "music": "Música",
    "news": "Noticias",
    "romance": "Romance",
    "sci-fi": "Ciencia ficción",
    "science fiction": "Ciencia ficción",
    "sports": "Deportes",
    "thriller": "Suspenso",
    "war": "Bélico",
    "western": "Western",
}

def _fold(value: str) -> str:
    return "".join(char for char in unicodedata.normalize("NFKD", value.lower())
                   if not unicodedata.combining(char))

def _clean_name(value: str) -> str:
    value = BRACKETED.sub(
        lambda match: " " if TECHNICAL_TAG.search(match.group()) else match.group(),
        value,
    )
    value = TECHNICAL_TAG.sub(" ", value)
    value = re.sub(r"[._]+", " ", value)
    return re.sub(r"\s+", " ", value).strip(" -|,;.:–—")

def _split_extinf(line: str) -> tuple[str, str, bool]:
    group_delimiters = list(
        re.finditer(r'\bgroup-title="[^"]*"\s*,', line, re.IGNORECASE)
    )
    for match in reversed(group_delimiters):
        delimiter = match.end() - 1
        if not re.match(r'\s*[\w-]+\s*=', line[delimiter + 1:]):
            return line[:delimiter], line[delimiter + 1:], True

    quoted = False
    escaped = False
    for index, character in enumerate(line):
        if character == '"' and not escaped:
            quoted = not quoted
        elif character == "," and not quoted:
            return line[:index], line[index + 1:], True

        if character == "\\" and quoted and not escaped:
            escaped = True
        else:
            escaped = False

    return line, "", False

def _episode_details(name: str) -> tuple[str, int, int, str] | None:
    for pattern in (EPISODE_CODE, EPISODE_X, EPISODE_WORDS):
        match = pattern.search(name)
        if not match:
            continue
        series = _clean_name(name[:match.start()])
        episode_title = _clean_name(name[match.end():])
        season = int(match.group("season"))
        episode = int(match.group("episode"))
        return series, season, episode, episode_title or f"Episodio {episode}"
    return None

def _series_details(name: str, attrs: dict, group: str) -> dict | None:
    details = _episode_details(name)
    declared = " ".join(
        attrs.get(key, "")
        for key in ("tvg-type", "type", "content-type")
    )
    series_name_attr = next(
        (attrs.get(key, "").strip() for key in SERIES_TYPE_KEYS if attrs.get(key)),
        "",
    )
    group_values = {_fold(value).strip() for value in re.split(r"[;,|/]", group)}
    is_series = bool(
        details
        or series_name_attr
        or SERIES_MARKER.search(_fold(declared))
        or (
            "series" in group_values
            and not attrs.get("tvg-id")
        )
    )
    if not is_series:
        return None

    def numeric_attr(*keys: str) -> int | None:
        for key in keys:
            match = re.search(r"\d+", attrs.get(key, ""))
            if match:
                return int(match.group())
        return None

    series_name = (
        series_name_attr
        or (details[0] if details and details[0] else "")
        or _clean_name(name)
    )
    return {
        "series": series_name,
        "season": details[1] if details else numeric_attr("tvg-season", "season"),
        "episode": details[2] if details else numeric_attr("tvg-episode", "episode"),
        "episode_title": details[3] if details else _clean_name(name),
    }

def _clean_group(group: str, content_type: str) -> str:
    if content_type == "series":
        return "Series"
    if not group.strip():
        return "Películas" if content_type == "vod" else "Sin categoría"

    labels = []
    ignored = {
        "general", "international", "internacional", "movie", "movies",
        "film", "films", "pelicula", "peliculas", "cine", "vod",
        "serie", "series",
    }
    for raw_label in re.split(r"[|;,/]+", group):
        label = _clean_name(raw_label)
        key = _fold(label).strip()
        if not key or key in ignored:
            continue
        label = GENRE_NAMES.get(key, label)
        if label not in labels:
            labels.append(label)

    if labels:
        return " · ".join(labels[:3])
    raw_keys = {_fold(value).strip() for value in re.split(r"[|;,/]+", group)}
    if "series" in raw_keys:
        return "Series"
    if raw_keys & {"movie", "movies", "film", "films", "pelicula", "peliculas", "cine"}:
        return "Películas"
    return "Películas" if content_type == "vod" else "Sin categoría"

def _content_type(
    attrs: dict,
    group: str,
    url: str,
    duration: float,
    is_series: bool = False,
) -> str:
    if is_series:
        return "series"
    declared = " ".join((attrs.get(key, "") for key in ("tvg-type", "type", "content-type")))
    if VOD_MARKER.search(_fold(declared)) or duration > 0:
        return "vod"
    path = urlsplit(url).path.lower()
    if SERIES_PATH.search(path) and not attrs.get("tvg-id"):
        return "series"
    if MOVIE_PATH.search(path) or re.search(r"(?:^|/)vod(?:/|$)", path) or any(path.endswith(ext) for ext in MOVIE_EXT):
        return "vod"
    groups = {_fold(value).strip() for value in re.split(r"[;,|/]", group)}
    if "vod" in groups:
        return "vod"
    # "Movies" is also used for linear movie channels; keep those live when they have an EPG id.
    if groups & VOD_GROUPS and not attrs.get("tvg-id"):
        return "vod"
    return "live"

def parse_m3u(text: str) -> list[dict]:
    channels, cur = [], None
    duration = -1.0
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("#EXTINF"):
            header, title, has_title = _split_extinf(line)
            attrs = dict(ATTR.findall(header))
            try:
                duration = float(
                    header.split(":", 1)[1].strip().split(None, 1)[0]
                )
            except (IndexError, ValueError):
                duration = -1.0
            raw_name = title.strip() if has_title else attrs.get("tvg-name", "Sin nombre")
            cleaned_name = _clean_name(raw_name) or "Sin nombre"
            series = _series_details(cleaned_name, attrs, attrs.get("group-title", ""))
            cur = {
                "_raw_name": cleaned_name,
                "logo": attrs.get("tvg-logo", ""),
                "_raw_group": attrs.get("group-title", ""),
                "_attrs": attrs,
                "_series": series,
            }
        elif line and not line.startswith("#") and cur:
            cur["url"] = line
            cur["id"] = hashlib.md5(line.encode()).hexdigest()[:12]
            attrs = cur.pop("_attrs")
            group = cur.pop("_raw_group")
            raw_name = cur.pop("_raw_name")
            series = cur.pop("_series") or _series_details(
                raw_name, attrs, group
            )
            content_type = _content_type(
                attrs, group, line, duration, bool(series)
            )
            if content_type == "series" and series is None:
                series = {
                    "series": raw_name,
                    "season": None,
                    "episode": None,
                    "episode_title": raw_name,
                }
            cur.update(
                {
                    "name": series["episode_title"] if series else raw_name,
                    "group": _clean_group(group, content_type),
                    "tvg_id": attrs.get("tvg-id", ""),
                    "series": series["series"] if series else "",
                    "season": series["season"] if series else None,
                    "episode": series["episode"] if series else None,
                    "episode_title": series["episode_title"] if series else "",
                    "type": content_type,
                }
            )
            tmdb_id = (attrs.get("tvg-tmdb") or attrs.get("tmdb-id") or "").strip()
            if tmdb_id:
                cur["tmdb_id"] = tmdb_id
            channels.append(cur)
            cur = None
    return channels
