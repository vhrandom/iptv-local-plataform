import unittest

from backend.app.services.m3u import parse_m3u


class ParseM3UTests(unittest.TestCase):
    def test_extracts_and_cleans_series_episode_metadata(self):
        playlist = (
            "#EXTM3U\n"
            '#EXTINF:-1 type="series" serie-title="The Office" '
            'tvg-season="01" tvg-episode="02" group-title="Comedy",'
            "S01E02 : Diversity.Day.1080p.WEB-DL.x264\n"
            "https://media.test/series/the-office/s01e02.m3u8\n"
        )

        [episode] = parse_m3u(playlist)

        self.assertEqual(episode["type"], "series")
        self.assertEqual(episode["series"], "The Office")
        self.assertEqual((episode["season"], episode["episode"]), (1, 2))
        self.assertEqual(episode["name"], "Diversity Day")
        self.assertEqual(episode["group"], "Series")

    def test_normalizes_movie_title_and_genre(self):
        playlist = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-type="movie" '
            'group-title="International | Sci-Fi;Movies;General",'
            "Interstellar.2014.1080p.BluRay.x265\n"
            "https://media.test/movies/interstellar.mp4\n"
        )

        [movie] = parse_m3u(playlist)

        self.assertEqual(movie["type"], "vod")
        self.assertEqual(movie["name"], "Interstellar 2014")
        self.assertEqual(movie["group"], "Ciencia ficción")

    def test_keeps_epg_series_genre_channels_live(self):
        playlist = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-id="series.channel" '
            'group-title="International | Series;Drama",Channel Name (1080p)\n'
            "https://media.test/live/channel.m3u8\n"
        )

        [channel] = parse_m3u(playlist)

        self.assertEqual(channel["type"], "live")
        self.assertEqual(channel["name"], "Channel Name")
        self.assertEqual(channel["series"], "")

    def test_preserves_tvg_tmdb_when_present(self):
        playlist = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-type="movie" tvg-tmdb="603" group-title="VOD",Matrix (1999)\n'
            "https://media.test/movies/matrix.mp4\n"
        )

        [movie] = parse_m3u(playlist)

        self.assertEqual(movie["tmdb_id"], "603")

    def test_commas_inside_quoted_attributes_do_not_leak_into_title(self):
        playlist = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-type="movie" '
            'tvg-description="A plot, with several, commas" '
            'director="A Director, Another Director" group-title="Drama",'
            "Only for Tereza | Rated: PG-13\n"
            "https://media.test/movies/only-for-tereza.mp4\n"
        )

        [movie] = parse_m3u(playlist)

        self.assertEqual(movie["name"], "Only for Tereza | Rated: PG-13")
        self.assertEqual(movie["group"], "Drama")

    def test_recovers_title_after_malformed_description_quotes(self):
        playlist = (
            "#EXTM3U\n"
            '#EXTINF:-1 tvg-type="movie" '
            'tvg-description="Content Rights" unquoted description, '
            'with commas" director="A Director" group-title="Drama",'
            "Clean title, with its subtitle\n"
            "https://media.test/movies/clean-title.mp4\n"
        )

        [movie] = parse_m3u(playlist)

        self.assertEqual(movie["name"], "Clean title, with its subtitle")
        self.assertEqual(movie["group"], "Drama")


if __name__ == "__main__":
    unittest.main()
