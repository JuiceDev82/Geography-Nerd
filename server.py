import argparse
import json
import os
import re
import tempfile
import threading
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit


APP_DIRECTORY = Path(__file__).resolve().parent
SCORE_FILE = APP_DIRECTORY / "scores.json"
SCORE_LOCK = threading.Lock()
VALID_MODES = {"countries", "flags", "birds", "maps", "animals"}
MAX_REQUEST_SIZE = 4096
MAX_NAME_LENGTH = 24
MAX_SCORES_PER_LEADERBOARD = 10
MAX_COUNTRIES = 196
MAX_ELAPSED_SECONDS = 31536000
PLAY_ID_PATTERN = re.compile(
    r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}",
    re.IGNORECASE,
)


def read_score_records(score_file):
    if not score_file.exists():
        return []
    with score_file.open("r", encoding="utf-8") as file:
        data = json.load(file)
    if not isinstance(data, dict) or not isinstance(data.get("scores"), list):
        raise ValueError("scores.json must contain a scores list")
    for record in data["scores"]:
        if isinstance(record, dict):
            record.setdefault("elapsedSeconds", None)
        elapsed_seconds = record.get("elapsedSeconds") if isinstance(record, dict) else None
        if (
            not isinstance(record, dict)
            or not isinstance(record.get("name"), str)
            or not record.get("name").strip()
            or len(record.get("name")) > MAX_NAME_LENGTH
            or not isinstance(record.get("mode"), str)
            or record.get("mode") not in VALID_MODES
            or isinstance(record.get("correct"), bool)
            or not isinstance(record.get("correct"), int)
            or isinstance(record.get("total"), bool)
            or not isinstance(record.get("total"), int)
            or isinstance(record.get("incorrect"), bool)
            or not isinstance(record.get("incorrect"), int)
            or not isinstance(record.get("createdAt"), str)
            or (
                elapsed_seconds is not None
                and (
                    isinstance(elapsed_seconds, bool)
                    or not isinstance(elapsed_seconds, int)
                    or elapsed_seconds < 0
                    or elapsed_seconds > MAX_ELAPSED_SECONDS
                )
            )
            or record.get("total") < 1
            or record.get("total") > MAX_COUNTRIES
            or record.get("correct") < 0
            or record.get("correct") > record.get("total")
            or record.get("incorrect") < 0
        ):
            raise ValueError("scores.json contains an invalid score record")
    return data["scores"]


def write_score_records(score_file, records):
    score_file.parent.mkdir(parents=True, exist_ok=True)
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            "w",
            encoding="utf-8",
            dir=score_file.parent,
            prefix=score_file.name + ".",
            suffix=".tmp",
            delete=False,
        ) as file:
            temporary_path = Path(file.name)
            json.dump({"scores": records}, file, ensure_ascii=False, indent=2)
            file.write("\n")
        os.replace(temporary_path, score_file)
    finally:
        if temporary_path is not None and temporary_path.exists():
            temporary_path.unlink()


def leaderboard_records(records, mode):
    selected = [record for record in records if record["mode"] == mode]
    selected.sort(
        key=lambda record: (
            -(record["correct"] / record["total"]),
            -record["correct"],
            record["incorrect"],
            record["elapsedSeconds"] if record["elapsedSeconds"] is not None else float("inf"),
            record["createdAt"],
        )
    )
    return selected[:MAX_SCORES_PER_LEADERBOARD]


def create_handler(score_file=SCORE_FILE):
    class GameRequestHandler(SimpleHTTPRequestHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, directory=str(APP_DIRECTORY), **kwargs)

        def send_json(self, status, payload):
            body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def send_api_error(self, status, message):
            self.send_json(status, {"error": message})

        def do_GET(self):
            request = urlsplit(self.path)
            if request.path != "/api/scores":
                return super().do_GET()

            params = parse_qs(request.query)
            mode = params.get("mode", [""])[0]
            if not isinstance(mode, str) or mode not in VALID_MODES:
                return self.send_api_error(400, "Choose a valid game mode.")
            try:
                with SCORE_LOCK:
                    records = read_score_records(score_file)
                self.send_json(200, {"scores": leaderboard_records(records, mode)})
            except (OSError, ValueError, json.JSONDecodeError) as error:
                self.send_api_error(500, "Could not read the scoreboard: " + str(error))

        def do_POST(self):
            if urlsplit(self.path).path != "/api/scores":
                return self.send_api_error(404, "Unknown API endpoint.")

            content_length = self.headers.get("Content-Length")
            if content_length is None:
                return self.send_api_error(411, "A request body is required.")
            try:
                body_size = int(content_length)
            except ValueError:
                return self.send_api_error(400, "Invalid request size.")
            if body_size < 0 or body_size > MAX_REQUEST_SIZE:
                return self.send_api_error(413, "Score submission is too large.")

            try:
                submission = json.loads(self.rfile.read(body_size).decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                return self.send_api_error(400, "Score submission must be valid JSON.")
            if not isinstance(submission, dict):
                return self.send_api_error(400, "Score submission must be a JSON object.")

            name = submission.get("name")
            mode = submission.get("mode")
            correct = submission.get("correct")
            total = submission.get("total")
            incorrect = submission.get("incorrect")
            elapsed_seconds = submission.get("elapsedSeconds")
            play_id = submission.get("playId")
            if not isinstance(play_id, str) or not PLAY_ID_PATTERN.fullmatch(play_id):
                return self.send_api_error(400, "Invalid play identifier.")
            play_id = play_id.lower()
            if not isinstance(name, str):
                return self.send_api_error(400, "Enter a display name.")
            name = name.strip()
            if (
                not name
                or len(name) > MAX_NAME_LENGTH
                or any(ord(character) < 32 or ord(character) == 127 for character in name)
            ):
                return self.send_api_error(
                    400, "Display names must be 1 to 24 characters without control characters."
                )
            if not isinstance(mode, str) or mode not in VALID_MODES:
                return self.send_api_error(400, "Choose a valid game mode.")
            if (
                isinstance(correct, bool)
                or not isinstance(correct, int)
                or isinstance(total, bool)
                or not isinstance(total, int)
                or isinstance(incorrect, bool)
                or not isinstance(incorrect, int)
                or isinstance(elapsed_seconds, bool)
                or not isinstance(elapsed_seconds, int)
                or total < 1
                or total > MAX_COUNTRIES
                or correct < 0
                or correct > total
                or incorrect < 0
                or incorrect > 1000000
                or elapsed_seconds < 0
                or elapsed_seconds > MAX_ELAPSED_SECONDS
            ):
                return self.send_api_error(400, "Score values are outside the allowed range.")

            record = {
                "name": name,
                "mode": mode,
                "correct": correct,
                "total": total,
                "incorrect": incorrect,
                "elapsedSeconds": elapsed_seconds,
                "playId": play_id,
                "createdAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace(
                    "+00:00", "Z"
                ),
            }
            try:
                with SCORE_LOCK:
                    records = read_score_records(score_file)
                    if any(record.get("playId") == play_id for record in records):
                        return self.send_api_error(
                            409, "A score has already been submitted for this play."
                        )
                    records.append(record)
                    write_score_records(score_file, records)
            except (OSError, ValueError, json.JSONDecodeError) as error:
                return self.send_api_error(500, "Could not save the score: " + str(error))
            self.send_json(201, {"score": record})

        def log_message(self, format_string, *args):
            super().log_message(format_string, *args)

    return GameRequestHandler


def main():
    parser = argparse.ArgumentParser(description="Serve Geography Nerd on your home network.")
    parser.add_argument("--host", default="0.0.0.0", help="Network interface to bind (default: all)")
    parser.add_argument("--port", type=int, default=8000, help="Port to serve on (default: 8000)")
    args = parser.parse_args()
    server = ThreadingHTTPServer((args.host, args.port), create_handler())
    print("Geography Nerd is available at http://localhost:{}/".format(args.port))
    print("On your phone, open http://<this-computer-ip>:{}/".format(args.port))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping Geography Nerd server.")
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
