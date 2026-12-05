import os
import tempfile
import unittest
from functools import partial
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx
from fastapi.testclient import TestClient
from google.auth.exceptions import RefreshError

import app as backend
import youtube_oauth

FIRST = "aaaaaaaaaaa"
SECOND = "bbbbbbbbbbb"
THIRD = "ccccccccccc"


def result(video_id, title="A &amp; B"):
    return {
        "id": {"videoId": video_id},
        "snippet": {
            "title": title,
            "channelTitle": "Artist",
            "publishedAt": "2024-01-01T00:00:00Z",
        },
    }


class BackendTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(backend.app)
        self.addCleanup(self.client.close)
        self.enterContext(patch.dict(os.environ, clear=True))

    def test_allocation_rounds_and_breaks_ties_in_request_order(self):
        self.assertEqual(backend.allocate({"house": 45, "disco": 45, "pop": 10}, 3),
                         {"house": 2, "disco": 1, "pop": 0})
        self.assertEqual(backend.allocate({"house": 60, "disco": 40}, 7),
                         {"house": 4, "disco": 3})

    def test_static_and_health_only_expose_configuration_flags(self):
        self.assertIn("DJ Big Spanish", self.client.get("/").text)
        with tempfile.TemporaryDirectory() as temp, patch("pathlib.Path.home", return_value=Path(temp)):
            path = youtube_oauth.token_path()
            path.parent.mkdir(parents=True)
            path.write_text("private token")
            with patch.dict(os.environ, YOUTUBE_API_KEY="private key", YOUTUBE_CLIENT_SECRETS_FILE=str(path)):
                self.assertEqual(self.client.get("/api/health").json(), {
                    "apiKeyConfigured": True,
                    "oauthClientConfigured": True,
                    "oauthTokenPresent": True,
                })

    def test_plan_validation(self):
        for invalid in [
            {"genres": {"house": 99}},
            {"genres": {"house": 50, "House": 50}},
            {"genres": {"house": "100"}},
            {"genres": {}},
            {"count": 51},
            {"clean": "true"},
            {"startYear": 2000},
            {"startYear": 2001, "endYear": 2000},
        ]:
            with self.subTest(invalid=invalid):
                payload = {"genres": {"house": 100}, "count": 3} | invalid
                self.assertEqual(self.client.post("/api/plan", json=payload).status_code, 422)

    def test_no_key_returns_503_without_search(self):
        with patch("app.search_genre") as search:
            response = self.client.post("/api/plan", json={"genres": {"house": 100}, "count": 3})
        self.assertEqual(response.status_code, 503)
        self.assertIn("YOUTUBE_API_KEY", response.json()["detail"])
        search.assert_not_called()

    def test_search_uses_official_api_and_returns_unique_metadata(self):
        requests = []

        def search(request):
            requests.append(request)
            params = request.url.params
            rows = [result(FIRST), result(FIRST), result(SECOND)] if params["q"].startswith("house") else [
                result(SECOND), result(THIRD), result("ddddddddddd")
            ]
            return httpx.Response(200, json={"items": rows})

        upstream = partial(httpx.Client, transport=httpx.MockTransport(search))
        with patch("app.httpx.Client", upstream), patch.dict(os.environ, YOUTUBE_API_KEY="test-key"):
            response = self.client.post("/api/plan", json={
                "genres": {"house": 67, "disco": 33}, "count": 3, "clean": True,
                "mood": "upbeat", "flow": "build", "startYear": 1990, "endYear": 2000,
            })

        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(requests), 2)
        for request in requests:
            self.assertEqual(str(request.url.copy_with(query=None)), backend.SEARCH_URL)
            self.assertEqual(request.url.params["videoCategoryId"], "10")
            self.assertEqual(request.url.params["safeSearch"], "strict")
            self.assertEqual(request.url.params["key"], "test-key")
            self.assertIn("upbeat build 1990-2000", request.url.params["q"])
            self.assertNotIn("publishedAfter", request.url.params)
            self.assertNotIn("publishedBefore", request.url.params)
        body = response.json()
        self.assertEqual([track["videoId"] for track in body["tracks"]], [FIRST, SECOND, THIRD])
        self.assertEqual(body["tracks"][0], {
            "videoId": FIRST, "title": "A & B", "channel": "Artist",
            "publishedAt": "2024-01-01T00:00:00Z",
            "url": f"https://music.youtube.com/watch?v={FIRST}", "genre": "house",
        })
        self.assertIn("upload date", " ".join(body["notes"]))
        self.assertIn("best-effort", " ".join(body["notes"]))

    def test_search_empty_or_failed_never_fabricates_tracks(self):
        for status in (200, 403):
            with self.subTest(status=status):
                mock = httpx.MockTransport(lambda request: httpx.Response(status, json={"items": []}))
                upstream = partial(httpx.Client, transport=mock)
                with patch("app.httpx.Client", upstream), patch.dict(os.environ, YOUTUBE_API_KEY="secret"):
                    response = self.client.post("/api/plan", json={"genres": {"house": 100}, "count": 2})
                if status == 200:
                    self.assertEqual(response.json()["tracks"], [])
                    self.assertIn("fewer unique matches", " ".join(response.json()["notes"]))
                else:
                    self.assertEqual(response.status_code, 502)
                    self.assertNotIn("secret", response.text)

    def test_no_mix_download_or_audio_inputs_or_routes(self):
        response = self.client.post("/api/plan", json={
            "genres": {"house": 100}, "count": 1, "mix": True, "download": True,
        })
        self.assertEqual(response.status_code, 422)
        for route in ("mix", "download", "audio"):
            self.assertEqual(self.client.get(f"/api/{route}").status_code, 404)
        paths = self.client.get("/openapi.json").json()["paths"]
        self.assertEqual(set(paths), {"/api/health", "/api/plan", "/api/playlists"})

    def test_playlist_validation_and_no_token(self):
        with patch("app.load_credentials", side_effect=FileNotFoundError), patch("app.build") as build:
            for title, ids in [(" ", [FIRST]), ("Road trip", []), ("Road trip", ["https://youtu.be/foo"])]:
                response = self.client.post("/api/playlists", json={"title": title, "videoIds": ids})
                self.assertEqual(response.status_code, 422)
            response = self.client.post("/api/playlists", json={"title": "Road trip", "videoIds": [FIRST]})
            self.assertEqual(response.status_code, 503)
            self.assertIn("python -m youtube_oauth", response.text)
            build.assert_not_called()

    def test_private_playlist_and_partial_failure(self):
        for fail in (False, True):
            with self.subTest(fail=fail):
                youtube = MagicMock()
                playlist_insert = youtube.playlists.return_value.insert
                playlist_insert.return_value.execute.return_value = {"id": "PL-test"}
                item_insert = youtube.playlistItems.return_value.insert
                item_insert.return_value.execute.side_effect = [{}, RefreshError("secret") if fail else {}]
                context = MagicMock()
                context.__enter__.return_value = youtube
                credentials = object()
                with patch("app.load_credentials", return_value=credentials), patch("app.build", return_value=context) as build:
                    response = self.client.post("/api/playlists", json={
                        "title": "Road trip", "videoIds": [SECOND, FIRST, SECOND]
                    })
                build.assert_called_once_with("youtube", "v3", credentials=credentials)
                playlist_insert.assert_called_once_with(part="snippet,status", body={
                    "snippet": {"title": "Road trip"}, "status": {"privacyStatus": "private"}
                })
                snippets = [call.kwargs["body"]["snippet"] for call in item_insert.call_args_list]
                self.assertEqual(snippets, [
                    {"playlistId": "PL-test", "resourceId": {"kind": "youtube#video", "videoId": video_id}}
                    for video_id in (SECOND, FIRST)
                ])
                self.assertEqual(response.status_code, 502 if fail else 201)
                body = response.json()["detail"] if fail else response.json()
                self.assertEqual(body["url"], "https://music.youtube.com/playlist?list=PL-test")
                self.assertEqual(body["insertedCount"], 1 if fail else 2)
                self.assertNotIn("secret", response.text)


class OAuthTests(unittest.TestCase):
    def test_token_is_saved_and_loaded_from_user_config(self):
        with tempfile.TemporaryDirectory() as temp, patch("pathlib.Path.home", return_value=Path(temp)):
            secrets = Path(temp) / "desktop.json"
            secrets.touch()
            with patch.dict(os.environ, YOUTUBE_CLIENT_SECRETS_FILE=str(secrets)), patch(
                "youtube_oauth.InstalledAppFlow.from_client_secrets_file"
            ) as make_flow, patch("builtins.print"):
                flow = make_flow.return_value
                flow.run_local_server.return_value.refresh_token = "test"
                flow.run_local_server.return_value.to_json.return_value = "{}"
                youtube_oauth.authorize()
            path = Path(temp) / ".config/dj-box/youtube-token.json"
            self.assertEqual(path.read_text(), "{}")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)
            self.assertEqual(youtube_oauth.token_path(), path)
            self.assertEqual(youtube_oauth.SCOPES, ["https://www.googleapis.com/auth/youtube.force-ssl"])
            make_flow.assert_called_once_with(str(secrets), scopes=youtube_oauth.SCOPES)
            flow.run_local_server.assert_called_once_with(
                host="127.0.0.1", port=0, open_browser=True, prompt="consent"
            )
            with patch("youtube_oauth.Credentials.from_authorized_user_file") as load:
                youtube_oauth.load_credentials()
            load.assert_called_once_with(str(path), scopes=youtube_oauth.SCOPES)
