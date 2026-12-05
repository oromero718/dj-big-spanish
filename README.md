# DJ Big Spanish

DJ Big Spanish is a personal playlist-curation companion hosted on the owner's Mac mini and controlled from an Android phone. It turns mood, genre shares, release years, flow, song count, and clean preference into a YouTube Music playlist, then hands playback off to the official YouTube Music app. It does not beat-match or mix audio.

Project plan and decisions: `~/Documents/SecondBrain/Projects/DJ Big Spanish/Project.md`.

The app uses official YouTube APIs/OAuth only; it does not download or extract audio.

## Setup on the Mac mini

1. In Google Cloud, enable YouTube Data API v3. Create an API key restricted to that API and an OAuth client of type **Desktop app**. If your OAuth consent screen is in testing, add the Google account that owns the YouTube channel as a test user. Download the client JSON and store it outside the repository, for example at `~/.config/dj-box/client-secret.json`. [Google's YouTube API setup guide](https://developers.google.com/youtube/data/quickstart/python)
2. Create a Python 3.12 virtual environment and install dependencies.

   ```sh
   python3.12 -m venv .venv
   source .venv/bin/activate
   python -m pip install -r requirements.txt
   ```

3. Set `YOUTUBE_API_KEY` in the server process environment. Set `YOUTUBE_CLIENT_SECRETS_FILE` to the client JSON path. Keep the actual key and client JSON outside the repo. If you keep shell exports in a private file, source that file before starting the app. `.env.example` lists the variable names.
4. Start the server on the Mac mini.

   ```sh
   python -m uvicorn app:app --host 127.0.0.1 --port 8000
   ```

5. In a Mac mini terminal with the virtual environment active and `YOUTUBE_CLIENT_SECRETS_FILE` set, authorize playlist writes.

   ```sh
   python -m youtube_oauth
   ```

   Sign in and grant consent in the browser Google opens. DJ Big Spanish stores the token at `~/.config/dj-box/youtube-token.json` with owner-only permissions. Use the same macOS user for the OAuth command and the server. Run the command again if Google revokes or expires access.
6. Connect the Mac mini and Android phone to your tailnet, then run `tailscale serve --bg http://127.0.0.1:8000` on the Mac mini. Restrict access to the owner using tailnet access rules because callers can create playlists in the authorized account. Open the HTTPS URL printed by Serve on Android. Keep the service private and leave Tailscale Funnel and public port forwarding disabled. Open `/docs` on that URL to use the API from the phone. Open a returned private playlist while signed into the same YouTube account. [Tailscale Serve documentation](https://tailscale.com/docs/reference/tailscale-cli/serve)

## API

- `GET /api/health` reports whether the API key is set, the OAuth client file exists, and the token file is present.
- `POST /api/plan` takes settings such as the JSON below. Genre percentages must be positive integers totaling 100. Count is 1–50, and mood, flow, year range, and clean preference are optional. The response includes tracks, per-genre target counts, and search notes. The service searches one page per genre with a nonzero target, so the plan may contain fewer tracks than requested.

  ```json
  {
    "genres": {"disco": 65, "house": 35},
    "count": 12,
    "mood": "upbeat",
    "flow": "gradual build",
    "startYear": 1990,
    "endYear": 2005,
    "clean": true
  }
  ```

- `POST /api/playlists` accepts a `title` and a `videoIds` array from the reviewed plan. It creates a private playlist in the submitted order, skipping repeat IDs, and returns its YouTube Music URL. If insertion stops partway, the error includes the URL and the count of confirmed insertions so you can review the playlist before retrying.

Run the credential-free tests with `python -m unittest discover -s tests -v`.
