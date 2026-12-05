"""Run python -m youtube_oauth on the Mac mini to authorize playlist writes."""

import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from google.auth.exceptions import GoogleAuthError
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from oauthlib.oauth2 import OAuth2Error
from requests.exceptions import RequestException

SCOPES = ["https://www.googleapis.com/auth/youtube.force-ssl"]


def token_path() -> Path:
    return Path.home() / ".config" / "dj-box" / "youtube-token.json"


def client_secrets_path() -> Path | None:
    value = os.environ.get("YOUTUBE_CLIENT_SECRETS_FILE", "").strip()
    return Path(value).expanduser() if value else None


def load_credentials() -> Credentials:
    return Credentials.from_authorized_user_file(str(token_path()), scopes=SCOPES)


def authorize() -> None:
    secrets = client_secrets_path()
    if secrets is None or not secrets.is_file():
        raise SystemExit("Set YOUTUBE_CLIENT_SECRETS_FILE to your OAuth Desktop client JSON path.")

    try:
        flow = InstalledAppFlow.from_client_secrets_file(str(secrets), scopes=SCOPES)
        credentials = flow.run_local_server(
            host="127.0.0.1", port=0, open_browser=True, prompt="consent"
        )
        if not credentials.refresh_token:
            raise SystemExit("Google did not grant offline access. Run authorization again.")
        destination = token_path()
        destination.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with NamedTemporaryFile(mode="w", encoding="utf-8", dir=destination.parent, delete=False) as file:
            pending = Path(file.name)
            try:
                file.write(credentials.to_json())
                file.close()
                pending.replace(destination)
            finally:
                pending.unlink(missing_ok=True)
    except (OSError, ValueError, GoogleAuthError, OAuth2Error, RequestException):
        raise SystemExit("Authorization failed. Check the Desktop client JSON and retry browser consent.") from None
    print(f"YouTube authorization saved to {destination}.")


if __name__ == "__main__":
    authorize()
