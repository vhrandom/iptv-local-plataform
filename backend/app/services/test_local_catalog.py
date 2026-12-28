import tempfile
import unittest
from pathlib import Path

from backend.app.core.config import settings
from backend.app.core.db import init_db
from backend.app.services import local_catalog, tmdb


class MatchCreditsTests(unittest.TestCase):
    def test_matches_movies_and_series_and_prefers_non_cam(self):
        channels = [
            {"id": "cam1", "type": "vod", "name": "Dune (2021) CAM", "group": "VOD CAM", "logo": "cam.jpg"},
            {"id": "hd1", "type": "vod", "name": "Dune (2021)", "group": "VOD", "logo": "hd.jpg"},
            {"id": "old1", "type": "vod", "name": "Dune (1984)", "group": "VOD", "logo": "old.jpg"},
            {"id": "kid1", "type": "vod", "name": "The Kid (Sin piedad) (2019)", "group": "VOD", "logo": "kid.jpg"},
            {"id": "ser1", "type": "series", "name": "Episodio 1", "series": "Como la vida misma / Mega", "logo": "ser.jpg"},
            {"id": "ser2", "type": "series", "name": "Episodio 2", "series": "Como la vida misma / Mega", "logo": "ser.jpg"},
        ]
        credits = [
            {"media_type": "movie", "tmdb_id": 438631, "title": "Dune", "original_title": "Dune",
             "year": "2021", "character": "Paul", "poster_url": "p1.jpg", "rating": 8.1},
            {"media_type": "movie", "tmdb_id": 841, "title": "Dune", "original_title": "Dune",
             "year": "1984", "character": "Paul", "poster_url": "p2.jpg", "rating": 7.0},
            {"media_type": "movie", "tmdb_id": 999, "title": "The Kid", "original_title": "The Kid",
             "year": "2019", "character": "Rio", "poster_url": "", "rating": 6.5},
            {"media_type": "tv", "tmdb_id": 700, "title": "Como la vida misma", "original_title": "Como la vida misma",
             "year": "2023", "character": "Ana", "poster_url": "", "rating": 7.2},
            {"media_type": "movie", "tmdb_id": 1000, "title": "No existe en la lista",
             "original_title": "No existe en la lista", "year": "2020", "character": "", "poster_url": "", "rating": 0},
        ]

        result = local_catalog.match_credits(credits, channels)

        self.assertEqual(result["available_count"], 4)
        self.assertEqual(result["total_credits"], 5)
        by_title = {(item["media_type"], item["title"], item["year"]): item for item in result["items"]}
        self.assertEqual(by_title[("movie", "Dune", "2021")]["channel_id"], "hd1")
        self.assertEqual(by_title[("movie", "Dune", "1984")]["channel_id"], "old1")
        self.assertEqual(by_title[("movie", "The Kid", "2019")]["channel_id"], "kid1")
        series = by_title[("tv", "Como la vida misma", "2023")]
        self.assertEqual(series["series"], "Como la vida misma / Mega")
        self.assertEqual(series["local_logo"], "ser.jpg")

    def test_matches_cached_tmdb_id_when_title_differs(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.old_db = settings.DB_PATH
        settings.DB_PATH = str(Path(self.tmp.name) / "test.db")
        init_db()
        try:
            tmdb.write_cache("movie-abc", {"available": True, "tmdb_id": 603})
            channels = [
                {"id": "movie-abc", "type": "vod", "name": "Título local distinto",
                 "group": "VOD", "logo": "local.jpg"},
            ]
            credits = [{
                "media_type": "movie", "tmdb_id": 603, "title": "Matrix",
                "original_title": "The Matrix", "year": "1999", "character": "Neo",
                "poster_url": "", "rating": 8.2,
            }]

            result = local_catalog.match_credits(credits, channels)

            self.assertEqual(result["available_count"], 1)
            self.assertEqual(result["items"][0]["channel_id"], "movie-abc")
            self.assertEqual(result["items"][0]["title"], "Matrix")
        finally:
            settings.DB_PATH = self.old_db
            self.tmp.cleanup()

    def test_title_variants_clean_quality_tags(self):
        variants = local_catalog.title_key_variants("Codigo: Venganza (2026) SUB")
        self.assertIn("codigo venganza", variants)


if __name__ == "__main__":
    unittest.main()
