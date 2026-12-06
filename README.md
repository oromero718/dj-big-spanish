# DJ Big Spanish

Personal playlist curator that runs entirely on an Android phone (installable web app, no server). Mood, genre shares, years, flow, count and clean preference become a private YouTube Music playlist via the official YouTube Data API. It does not download audio or beat-match.

Live: https://oromero718.github.io/dj-big-spanish/ (static files in `docs/`).

## One-time setup (Google Cloud)
1. Enable **YouTube Data API v3**.
2. Create an **API key** restricted to that API.
3. Configure the OAuth consent screen (add your Google account as a test user) and create an OAuth client of type **Web application** with authorized JavaScript origin `https://oromero718.github.io`.
4. Open the app on your phone → Settings → paste the API key and client ID → Save. They stay in the phone's local storage only.
5. Chrome menu → Add to Home screen.

## Notes
- Search costs 100 quota units per genre; the default 10,000/day allows ~30+ plans.
- Year range is a search hint only; Clean (SafeSearch strict) is best-effort.
- The earlier Mac mini FastAPI backend is in git history (commit b8ac9f5).
