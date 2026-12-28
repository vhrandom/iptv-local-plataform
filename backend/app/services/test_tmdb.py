import asyncio
import tempfile
import time
import unittest
from pathlib import Path
from unittest import mock

import httpx

from backend.app.core.config import settings
from backend.app.core.db import init_db
from backend.app.services import tmdb


class TitleYearTests(unittest.TestCase):
    def test_extracts_trailing_year(self):
        self.assertEqual(tmdb.extract_title_year("Interstellar 2014"), ("Interstellar", "2014"))

    def test_extracts_bracketed_year(self):
        self.assertEqual(tmdb.extract_title_year("Dune (2021)"), ("Dune", "2021"))

    def test_keeps_numeric_title_without_year(self):
        self.assertEqual(tmdb.extract_title_year("1917"), ("1917", None))
        self.assertEqual(tmdb.extract_title_year("Blade Runner 2049"), ("Blade Runner 2049", None))


class ScoreTests(unittest.TestCase):
    def test_prefers_exact_title_and_year(self):
        results = [
            {"id": 1, "title": "Dune", "release_date": "1984-12-14", "popularity": 40},
            {"id": 2, "title": "Dune", "release_date": "2021-10-22", "popularity": 90},
            {"id": 3, "title": "Dune Drifter", "release_date": "2021-01-01", "popularity": 5},
        ]
        best = max(results, key=lambda item: tmdb.score_result(item, "Dune", "2021"))
        self.assertEqual(best["id"], 2)

    def test_normalizes_movie_details(self):
        details = {
            "id": 603,
            "title": "Matrix",
            "original_title": "The Matrix",
            "release_date": "1999-03-31",
            "overview": "Un hacker descubre la verdad.",
            "tagline": "Bienvenido al mundo real.",
            "runtime": 136,
            "vote_average": 8.234,
            "vote_count": 25000,
            "genres": [{"name": "Acción"}, {"name": "Ciencia ficción"}],
            "poster_path": "/poster.jpg",
            "backdrop_path": "/backdrop.jpg",
            "external_ids": {"imdb_id": "tt0133093"},
            "credits": {
                "cast": [
                    {"id": 1, "name": "Keanu Reeves", "character": "Neo", "profile_path": "/keanu.jpg"},
                    {"id": 2, "name": "Carrie-Anne Moss", "character": "Trinity", "profile_path": None},
                ],
                "crew": [
                    {"name": "Lana Wachowski", "job": "Director"},
                    {"name": "Lilly Wachowski", "job": "Director"},
                    {"name": "Otra Persona", "job": "Producer"},
                ],
            },
        }

        movie = tmdb.normalize_movie(details, "Matrix", "1999")

        self.assertTrue(movie["available"])
        self.assertEqual(movie["title"], "Matrix")
        self.assertEqual(movie["year"], "1999")
        self.assertEqual(movie["rating"], 8.2)
        self.assertEqual(movie["runtime"], 136)
        self.assertEqual(movie["genres"], ["Acción", "Ciencia ficción"])
        self.assertEqual(movie["poster_url"], "https://image.tmdb.org/t/p/w500/poster.jpg")
        self.assertEqual(movie["backdrop_url"], "https://image.tmdb.org/t/p/w1280/backdrop.jpg")
        self.assertEqual(movie["cast"][0]["profile_url"], "https://image.tmdb.org/t/p/w185/keanu.jpg")
        self.assertEqual(movie["cast"][1]["profile_url"], "")
        self.assertEqual(movie["directors"], ["Lana Wachowski", "Lilly Wachowski"])

    def test_prefers_series_title_and_first_air_year(self):
        results = [
            {"id": 1, "name": "Foundation", "first_air_date": "2010-01-01", "popularity": 10},
            {"id": 2, "name": "Foundation", "first_air_date": "2021-09-24", "popularity": 20},
            {"id": 3, "name": "Foundation: Origins", "first_air_date": "2021-01-01", "popularity": 50},
        ]
        best = max(results, key=lambda item: tmdb.score_series_result(item, "Foundation", "2021"))
        self.assertEqual(best["id"], 2)

    def test_normalizes_series_details(self):
        details = {
            "id": 123,
            "name": "The Office",
            "original_name": "The Office",
            "first_air_date": "2005-03-24",
            "overview": "Una oficina muy particular.",
            "vote_average": 8.6,
            "vote_count": 5000,
            "poster_path": "/office.jpg",
            "backdrop_path": "/office-wide.jpg",
            "number_of_seasons": 9,
            "number_of_episodes": 201,
            "episode_run_time": [22],
            "genres": [{"name": "Comedia"}],
            "created_by": [{"name": "Greg Daniels"}],
            "credits": {"cast": [{"id": 1, "name": "Steve Carell", "character": "Michael Scott", "profile_path": "/steve.jpg"}]},
        }
        series = tmdb.normalize_series(details, "The Office", "2005")
        self.assertTrue(series["available"])
        self.assertEqual(series["media_type"], "tv")
        self.assertEqual(series["year"], "2005")
        self.assertEqual(series["poster_url"], "https://image.tmdb.org/t/p/w500/office.jpg")
        self.assertEqual(series["backdrop_url"], "https://image.tmdb.org/t/p/w1280/office-wide.jpg")
        self.assertEqual(series["creators"], ["Greg Daniels"])
        self.assertEqual(series["number_of_episodes"], 201)
        self.assertEqual(series["cast"][0]["name"], "Steve Carell")


class FakeResponse:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.request = httpx.Request("GET", "https://api.themoviedb.org/3/test")

    def raise_for_status(self):
        if self.status_code >= 400:
            raise httpx.HTTPStatusError("error", request=self.request, response=self)

    def json(self):
        return self._payload


class FakeClient:
    def __init__(self, responses):
        self.responses = responses
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *_args):
        return False

    async def get(self, url, params=None):
        self.calls.append((url, params))
        for suffix, response in self.responses.items():
            if url.endswith(suffix):
                return response
        return FakeResponse(404, {})


class FetchMovieTests(unittest.TestCase):
    def test_missing_api_key_is_controlled_error(self):
        with mock.patch.object(settings, "TMDB_API_KEY", ""):
            with self.assertRaises(tmdb.TMDBError) as ctx:
                asyncio.run(tmdb.fetch_movie("Matrix", "1999"))
        self.assertIn("TMDB_API_KEY", str(ctx.exception))

    def test_fetches_search_and_details(self):
        responses = {
            "/search/movie": FakeResponse(200, {
                "results": [{
                    "id": 603,
                    "title": "Matrix",
                    "release_date": "1999-03-31",
                    "popularity": 80,
                }],
            }),
            "/movie/603": FakeResponse(200, {
                "id": 603,
                "title": "Matrix",
                "release_date": "1999-03-31",
                "overview": "Sinopsis",
                "credits": {"cast": [], "crew": []},
            }),
        }
        client = FakeClient(responses)
        with mock.patch.object(settings, "TMDB_API_KEY", "clave-secreta"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            movie = asyncio.run(tmdb.fetch_movie("Matrix", "1999"))

        self.assertTrue(movie["available"])
        self.assertEqual(movie["overview"], "Sinopsis")
        self.assertEqual(len(client.calls), 2)
        search_url, search_params = client.calls[0]
        self.assertTrue(search_url.endswith("/search/movie"))
        self.assertEqual(search_params["query"], "Matrix")
        self.assertEqual(search_params["primary_release_year"], "1999")
        self.assertEqual(search_params["api_key"], "clave-secreta")
        details_params = client.calls[1][1]
        self.assertIn("credits", details_params["append_to_response"])

    def test_accepts_v4_bearer_token_without_query_param(self):
        responses = {
            "/search/movie": FakeResponse(200, {"results": []}),
        }
        client = FakeClient(responses)
        token = "eyJhbGciOiJIUzI1NiJ9.payload.signature"
        with mock.patch.object(settings, "TMDB_API_KEY", token), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client) as client_cls:
            asyncio.run(tmdb.fetch_movie("Matrix", "1999"))
        self.assertNotIn("api_key", client.calls[0][1])
        headers = client_cls.call_args.kwargs["headers"]
        self.assertEqual(headers["Authorization"], f"Bearer {token}")

    def test_not_found_returns_unavailable(self):
        client = FakeClient({"/search/movie": FakeResponse(200, {"results": []})})
        with mock.patch.object(settings, "TMDB_API_KEY", "clave"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            movie = asyncio.run(tmdb.fetch_movie("Inexistente", "2020"))
        self.assertFalse(movie["available"])
        self.assertEqual(movie["reason"], "not_found")
        # Reintenta sin año cuando la búsqueda filtrada no devuelve resultados.
        self.assertEqual(len(client.calls), 2)
        self.assertNotIn("year", client.calls[1][1])

    def test_auth_error_does_not_leak_api_key(self):
        client = FakeClient({"/search/movie": FakeResponse(401, {"status_message": "bad key"})})
        with mock.patch.object(settings, "TMDB_API_KEY", "clave-secreta"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            with self.assertRaises(tmdb.TMDBError) as ctx:
                asyncio.run(tmdb.fetch_movie("Matrix", "1999"))
        self.assertIn("TMDB rechazó la clave API", str(ctx.exception))
        self.assertNotIn("clave-secreta", str(ctx.exception))


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_db = settings.DB_PATH
        settings.DB_PATH = str(Path(self.tmp.name) / "test.db")
        init_db()

    def tearDown(self):
        settings.DB_PATH = self.old_db
        self.tmp.cleanup()

    def test_cache_roundtrip_and_expiry(self):
        payload = {"available": True, "title": "Matrix", "overview": "Sinopsis"}
        tmdb.write_cache("movie-1", payload)

        cached = tmdb.read_cache("movie-1")
        self.assertEqual(cached["title"], "Matrix")
        self.assertTrue(cached["cached"])

        with tmdb.conn() as connection:
            connection.execute(
                "UPDATE metadata_cache SET updated_at=? WHERE channel_id=?",
                (time.time() - settings.TMDB_CACHE_TTL - 5, "movie-1"),
            )
        self.assertIsNone(tmdb.read_cache("movie-1"))

        tmdb.write_cache("movie-1", payload)
        tmdb.clear_cache()
        self.assertIsNone(tmdb.read_cache("movie-1"))

    def test_not_found_cache_expires_sooner(self):
        tmdb.write_cache("movie-2", {"available": False, "reason": "not_found"})
        with tmdb.conn() as connection:
            connection.execute(
                "UPDATE metadata_cache SET updated_at=? WHERE channel_id=?",
                (time.time() - tmdb.NOT_FOUND_TTL - 1, "movie-2"),
            )
        self.assertIsNone(tmdb.read_cache("movie-2"))


class ExpandSearchTests(unittest.TestCase):
    def setUp(self):
        tmdb._search_expand_cache.clear()

    def tearDown(self):
        tmdb._search_expand_cache.clear()

    def test_expands_bilingual_terms_and_uses_cache(self):
        class MultiFakeClient:
            def __init__(self):
                self.calls = []

            async def __aenter__(self):
                return self

            async def __aexit__(self, *args):
                return False

            async def get(self, url, params=None):
                self.calls.append((url, dict(params or {})))
                lang = (params or {}).get("language")
                if lang == "es-MX":
                    return FakeResponse(200, {
                        "results": [
                            {
                                "media_type": "movie",
                                "title": "El Hombre Araña",
                                "original_title": "Spider-Man",
                            },
                            {
                                "media_type": "person",
                                "name": "Tom Holland",
                            },
                        ],
                    })
                return FakeResponse(200, {
                    "results": [
                        {
                            "media_type": "movie",
                            "title": "Spider-Man",
                            "original_title": "Spider-Man",
                        },
                        {
                            "media_type": "tv",
                            "name": "Spider-Man: The Animated Series",
                            "original_name": "Spider-Man: The Animated Series",
                        },
                    ],
                })

        client = MultiFakeClient()
        with mock.patch.object(settings, "TMDB_API_KEY", "clave-secreta"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            terms = asyncio.run(tmdb.expand_search_terms("Spider Man"))
            cached_terms = asyncio.run(tmdb.expand_search_terms("  spider   man "))

        self.assertEqual(
            terms,
            ["El Hombre Araña", "Spider-Man", "Spider-Man: The Animated Series"],
        )
        self.assertEqual(cached_terms, terms)
        self.assertEqual(len(client.calls), 2)
        self.assertEqual({c[1]["language"] for c in client.calls}, {"es-MX", "en-US"})


class PersonTests(unittest.TestCase):
    def test_search_person_uses_es_mx_and_normalizes_profiles(self):
        responses = {
            "/search/person": FakeResponse(200, {
                "results": [
                    {
                        "id": 31,
                        "name": "Tom Hanks",
                        "profile_path": "/tom.jpg",
                        "known_for_department": "Acting",
                        "popularity": 88.5,
                        "adult": False,
                        "known_for": [
                            {"media_type": "movie", "title": "Forrest Gump"},
                            {"media_type": "tv", "name": "Band of Brothers"},
                        ],
                    },
                    {
                        "id": 99,
                        "name": "Persona Adulta",
                        "profile_path": None,
                        "adult": True,
                    },
                ],
            }),
        }
        client = FakeClient(responses)
        with mock.patch.object(settings, "TMDB_API_KEY", "clave-secreta"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            data = asyncio.run(tmdb.search_person("tom hanks"))

        self.assertTrue(data["available"])
        self.assertEqual(len(data["results"]), 1)
        person = data["results"][0]
        self.assertEqual(person["name"], "Tom Hanks")
        self.assertEqual(person["profile_url"], "https://image.tmdb.org/t/p/w300/tom.jpg")
        self.assertEqual(person["known_for"], ["Forrest Gump", "Band of Brothers"])
        url, params = client.calls[0]
        self.assertTrue(url.endswith("/search/person"))
        self.assertEqual(params["language"], "es-MX")
        self.assertEqual(params["query"], "tom hanks")

    def test_fetch_person_credits_filters_and_dedupes(self):
        responses = {
            "/person/31/combined_credits": FakeResponse(200, {
                "cast": [
                    {
                        "media_type": "movie", "id": 100, "title": "Forrest Gump",
                        "original_title": "Forrest Gump", "release_date": "1994-07-06",
                        "character": "Forrest", "poster_path": "/gump.jpg",
                        "vote_average": 8.8, "popularity": 50,
                    },
                    {
                        "media_type": "movie", "id": 100, "title": "Forrest Gump",
                        "original_title": "Forrest Gump", "release_date": "1994-07-06",
                        "character": "Forrest", "poster_path": "/gump.jpg",
                        "vote_average": 8.8, "popularity": 40,
                    },
                    {
                        "media_type": "tv", "id": 200, "name": "Band of Brothers",
                        "original_name": "Band of Brothers", "first_air_date": "2001-09-09",
                        "character": "Narrador", "poster_path": "/bob.jpg",
                        "vote_average": 8.9, "popularity": 20,
                    },
                ],
            }),
        }
        client = FakeClient(responses)
        with mock.patch.object(settings, "TMDB_API_KEY", "clave-secreta"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            data = asyncio.run(tmdb.fetch_person_credits(31))

        self.assertTrue(data["available"])
        self.assertEqual(len(data["items"]), 2)
        self.assertEqual(data["items"][0]["media_type"], "movie")
        self.assertEqual(data["items"][0]["title"], "Forrest Gump")
        self.assertEqual(data["items"][0]["year"], "1994")
        self.assertEqual(data["items"][0]["poster_url"], "https://image.tmdb.org/t/p/w500/gump.jpg")
        self.assertEqual(data["items"][1]["media_type"], "tv")
        self.assertEqual(data["items"][1]["year"], "2001")
        self.assertEqual(client.calls[0][1]["language"], "es-MX")

    def test_fetch_person_details(self):
        responses = {
            "/person/31": FakeResponse(200, {
                "id": 31,
                "name": "Tom Hanks",
                "profile_path": "/tom.jpg",
                "known_for_department": "Acting",
                "popularity": 10,
            }),
        }
        client = FakeClient(responses)
        with mock.patch.object(settings, "TMDB_API_KEY", "clave-secreta"), \
                mock.patch.object(tmdb.httpx, "AsyncClient", return_value=client):
            person = asyncio.run(tmdb.fetch_person(31))

        self.assertTrue(person["available"])
        self.assertEqual(person["name"], "Tom Hanks")
        self.assertEqual(person["profile_url"], "https://image.tmdb.org/t/p/w300/tom.jpg")

    def test_person_cache_keys_are_distinct(self):
        self.assertNotEqual(tmdb.person_cache_key(31), tmdb.person_credits_cache_key(31))
        self.assertNotEqual(tmdb.person_search_cache_key("Tom Hanks"), tmdb.person_cache_key(31))


if __name__ == "__main__":
    unittest.main()
