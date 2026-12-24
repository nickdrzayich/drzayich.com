"""Read-only smoke check for a temporary public archive window."""

import json
import subprocess
from urllib.error import HTTPError
from urllib.request import Request, urlopen


SUPABASE = "https://rkcajhviahyydaygeqjj.supabase.co/rest/v1/rpc/"
KEY = "sb_publishable_Byctw1E0fkD_amRzK0woQg_0ZM7mDmD"
WORKER = "https://drzayich-family-archive-api.drzayich-archive-714ac827.workers.dev/api/"


def request(url, *, data=None, headers=None):
    if url.startswith(WORKER):
        command = ["curl", "--silent", "--show-error", "--max-time", "20", "--write-out", "\n%{http_code}"]
        for name, value in (headers or {}).items():
            command.extend(["--header", f"{name}: {value}"])
        if data is not None:
            command.extend(["--request", "POST", "--data-binary", data.decode()])
        command.append(url)
        output = subprocess.run(command, check=True, capture_output=True, text=True).stdout
        body, code = output.rsplit("\n", 1)
        status = int(code)
        return status, json.loads(body) if status == 200 else {"error_prefix": body[:80]}
    try:
        with urlopen(Request(url, data=data, headers=headers or {}), timeout=20) as response:
            return response.status, json.load(response)
    except HTTPError as error:
        return error.code, None


def rpc(name, payload=None):
    status, result = request(
        SUPABASE + name,
        data=json.dumps(payload or {}).encode(),
        headers={"apikey": KEY, "Authorization": "Bearer " + KEY, "Content-Type": "application/json"},
    )
    assert status == 200, f"Supabase {name} returned HTTP {status}"
    return result


window = rpc("public_archive_status")
assert window["active"] is True, "Public window is closed"
videos = rpc("public_videos")
assert len(videos) == 4, f"Expected four published DVDs, got {len(videos)}"
assert all(video["status"] == "published" for video in videos)
status, playback = request(WORKER + "playback/" + videos[0]["id"])
assert status == 200 and playback.get("url", "").startswith(WORKER + "media/"), f"Anonymous playback returned HTTP {status}: {playback.get('error_prefix', '')}"
status, _ = request(WORKER + "photos")
assert status == 401, f"Anonymous photo list returned HTTP {status}"
status, _ = request(WORKER + "uploads/start", data=b"{}", headers={"Content-Type": "application/json"})
assert status == 401, f"Anonymous upload returned HTTP {status}"
print("Public published DVD listing and playback passed; photos and uploads remain private.")
