import os
from html import unescape
from pathlib import Path
from typing import Annotated

import httpx
from fastapi import FastAPI, HTTPException
from fastapi.staticfiles import StaticFiles
from google.auth.exceptions import GoogleAuthError
from googleapiclient.discovery import build
from googleapiclient.errors import HttpError
from httplib2 import HttpLib2Error
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator

from youtube_oauth import client_secrets_path, load_credentials, token_path

SEARCH_URL = "https://www.googleapis.com/youtube/v3/search"
MUSIC_URL = "https://music.youtube.com"
YEAR_NOTE = (
    "The year range is included only as search context. YouTube publishedAt is the "
    "upload date, not the verified original release year."
)
CLEAN_NOTE = "YouTube strict SafeSearch is best-effort and does not guarantee clean tracks."
OAUTH_SETUP = "Run python -m youtube_oauth on the Mac mini to authorize YouTube playlist access."

Genre = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Context = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=80)]
VideoId = Annotated[str, StringConstraints(pattern=r"^[A-Za-z0-9_-]{11}$")]


class PlanSettings(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    genres: dict[Genre, Annotated[int, Field(ge=1, le=100)]] = Field(min_length=1, max_length=10)
    count: int = Field(ge=1, le=50)
    mood: Context | None = None
    flow: Context | None = None
    startYear: int | None = Field(default=None, ge=1900, le=2100)
    endYear: int | None = Field(default=None, ge=1900, le=2100)
    clean: bool = False

    @model_validator(mode="after")
    def validate_settings(self):
        if sum(self.genres.values()) != 100:
            raise ValueError("Genre percentages must total 100.")
        if len({genre.casefold() for genre in self.genres}) != len(self.genres):
            raise ValueError("Genre names must be unique.")
        if (self.startYear is None) != (self.endYear is None):
            raise ValueError("Provide both startYear and endYear.")
        if self.startYear is not None and self.startYear > self.endYear:
            raise ValueError("startYear must be at or before endYear.")
        return self


class PlaylistRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)

    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=150)
    ]
    videoIds: list[VideoId] = Field(min_length=1, max_length=50)


def api_key() -> str:
    return os.environ.get("YOUTUBE_API_KEY", "").strip()


def allocate(genres: dict[str, int], count: int) -> dict[str, int]:
    """Round by largest remainder, using input order to resolve ties."""
    shares = {genre: divmod(count * percent, 100) for genre, percent in genres.items()}
    allocation = {genre: whole for genre, (whole, _) in shares.items()}
    remaining = count - sum(allocation.values())
    by_remainder = sorted(shares, key=lambda genre: shares[genre][1], reverse=True)
    for genre in by_remainder[:remaining]:
        allocation[genre] += 1
    return allocation


def search_genre(
    client: httpx.Client, key: str, genre: str, settings: PlanSettings
) -> list[dict]:
    terms = [genre, "music", settings.mood, settings.flow]
    if settings.startYear is not None:
        terms.append(f"{settings.startYear}-{settings.endYear}")
    response = client.get(
        SEARCH_URL,
        params={
            "key": key,
            "part": "snippet",
            "type": "video",
            "videoCategoryId": "10",
            "safeSearch": "strict" if settings.clean else "moderate",
            "maxResults": 50,
            "q": " ".join(term for term in terms if term),
        },
    )
    response.raise_for_status()
    return response.json()["items"]


app = FastAPI(title="DJ Big Spanish")


@app.get("/api/health")
def health():
    secrets = client_secrets_path()
    return {
        "apiKeyConfigured": bool(api_key()),
        "oauthClientConfigured": secrets is not None and secrets.is_file(),
        "oauthTokenPresent": token_path().is_file(),
    }


@app.post("/api/plan")
def plan(settings: PlanSettings):
    key = api_key()
    if not key:
        raise HTTPException(
            503, "Set YOUTUBE_API_KEY in the server environment and restart DJ Big Spanish."
        )

    allocation = allocate(settings.genres, settings.count)
    tracks = []
    seen = set()
    try:
        with httpx.Client(timeout=10) as client:
            for genre, target in allocation.items():
                if not target:
                    continue
                for item in search_genre(client, key, genre, settings):
                    video_id = item["id"].get("videoId")
                    if not video_id or video_id in seen:
                        continue
                    snippet = item["snippet"]
                    tracks.append({
                        "videoId": video_id,
                        "title": unescape(snippet["title"]),
                        "channel": unescape(snippet["channelTitle"]),
                        "publishedAt": snippet["publishedAt"],
                        "url": f"{MUSIC_URL}/watch?v={video_id}",
                        "genre": genre,
                    })
                    seen.add(video_id)
                    target -= 1
                    if target == 0:
                        break
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, "YouTube search failed. Check API key access and quota, then retry.") from None

    notes = [YEAR_NOTE, CLEAN_NOTE]
    if len(tracks) < settings.count:
        notes.append("YouTube returned fewer unique matches than requested for the genre shares.")
    return {"tracks": tracks, "allocation": allocation, "notes": notes}


@app.post("/api/playlists", status_code=201)
def create_playlist(review: PlaylistRequest):
    try:
        credentials = load_credentials()
    except (OSError, ValueError):
        raise HTTPException(503, OAUTH_SETUP) from None

    playlist_id = None
    inserted = 0
    try:
        with build("youtube", "v3", credentials=credentials) as youtube:
            playlist = youtube.playlists().insert(
                part="snippet,status",
                body={
                    "snippet": {"title": review.title},
                    "status": {"privacyStatus": "private"},
                },
            ).execute()
            playlist_id = playlist["id"]
            for video_id in dict.fromkeys(review.videoIds):
                youtube.playlistItems().insert(
                    part="snippet",
                    body={"snippet": {
                        "playlistId": playlist_id,
                        "resourceId": {"kind": "youtube#video", "videoId": video_id},
                    }},
                ).execute()
                inserted += 1
    except (GoogleAuthError, HttpError, HttpLib2Error, OSError, KeyError) as error:
        if playlist_id is not None:
            raise HTTPException(502, {
                "message": "Playlist created, but item insertion stopped. Review it before retrying.",
                "url": f"{MUSIC_URL}/playlist?list={playlist_id}",
                "insertedCount": inserted,
            }) from None
        if isinstance(error, GoogleAuthError) or (
            isinstance(error, HttpError) and error.resp.status == 401
        ):
            raise HTTPException(503, OAUTH_SETUP) from None
        raise HTTPException(502, "YouTube could not confirm playlist creation.") from None

    return {
        "playlistId": playlist_id,
        "url": f"{MUSIC_URL}/playlist?list={playlist_id}",
        "insertedCount": inserted,
    }


app.mount("/", StaticFiles(directory=Path(__file__).with_name("web"), html=True), name="web")
