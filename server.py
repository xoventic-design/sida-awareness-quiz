#!/usr/bin/env python3
"""
سيرفر مسابقة التوعية الصحية التفاعلي
Zero-dependency Python 3 server: static files + JSON API + Server-Sent Events.

Run:  python server.py
Then: http://127.0.0.1:3000

Environment variables (all optional):
  PORT               default 3000
  PUBLIC_BASE_URL    public origin used inside the QR code (e.g. https://quiz.example.com)
                     falls back to RENDER_EXTERNAL_URL / RAILWAY_PUBLIC_DOMAIN when present
  ROOM_TTL_HOURS     default 12
  OPEN_BROWSER       set to 1 to open the quiz in the default browser on start
"""

from __future__ import annotations

import json
import os
import queue
import re
import secrets
import socket
import sys
import threading
import time
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

ROOT = Path(__file__).resolve().parent
PUBLIC = ROOT / "public"
DATA = ROOT / "data"
ROOMS_FILE = DATA / "rooms.json"

PORT = int(os.environ.get("PORT", "3000"))
PUBLIC_BASE_URL = os.environ.get("PUBLIC_BASE_URL", "").strip().rstrip("/")
if not PUBLIC_BASE_URL:
    render_url = os.environ.get("RENDER_EXTERNAL_URL", "").strip().rstrip("/")
    railway_domain = os.environ.get("RAILWAY_PUBLIC_DOMAIN", "").strip().rstrip("/")
    PUBLIC_BASE_URL = render_url or (f"https://{railway_domain}" if railway_domain else "")
ROOM_TTL_HOURS = float(os.environ.get("ROOM_TTL_HOURS", "12"))
QUESTION_COUNT = 7
QUIZ_SECONDS = 300  # one shared five-minute window for all seven questions

# The correct answers never leave the server until the host reveals the question.
# Sets are used because several of the supplied questions have more than one valid choice.
CORRECT_KEYS = [
    {"C", "D"},          # 1 - طرق الانتقال
    {"A", "B", "C"},     # 2 - من الأم إلى الجنين
    {"A", "B", "C"},     # 3 - الجواب الخطأ (طرق لا تنقل الفيروس)
    {"C"},               # 4 - الحالة الوبائية بتونس
    {"A"},               # 5 - مراكز الكشف في تونس
    {"A"},               # 6 - التحليل تطوعي
    {"B", "C", "D"},     # 7 - الوقاية
]

ALLOWED_LIMITS = {2, 4, 8, 16, None}
LOCK = threading.RLock()
ROOMS: dict[str, dict] = {}
SUBSCRIBERS: dict[str, set[queue.Queue]] = {}


# --------------------------------------------------------------------------- #
# Persistence
# --------------------------------------------------------------------------- #
def load_rooms() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    if not ROOMS_FILE.exists():
        return
    try:
        raw = json.loads(ROOMS_FILE.read_text(encoding="utf-8"))
        for room in raw.get("rooms", []):
            if isinstance(room, dict) and room.get("code"):
                room.setdefault("durationSeconds", QUIZ_SECONDS)
                for player in room.get("players", []):
                    player.setdefault("completed", False)
                if room.get("status") == "revealed":
                    room["status"] = "finished"
                    room["deadline"] = None
                ROOMS[str(room["code"])] = room
    except Exception as exc:  # pragma: no cover - defensive startup path
        print(f"[warn] could not read {ROOMS_FILE.name}: {exc}", flush=True)


def save_rooms() -> None:
    DATA.mkdir(parents=True, exist_ok=True)
    payload = {"rooms": list(ROOMS.values())}
    tmp = ROOMS_FILE.with_suffix(".json.tmp")
    try:
        tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, ROOMS_FILE)
    except Exception as exc:  # pragma: no cover - disk failures should not kill a game
        print(f"[warn] could not save rooms: {exc}", flush=True)


def prune_rooms() -> None:
    cutoff = time.time() - ROOM_TTL_HOURS * 3600
    stale = [code for code, room in ROOMS.items() if float(room.get("createdAt", 0)) < cutoff]
    for code in stale:
        ROOMS.pop(code, None)
        SUBSCRIBERS.pop(code, None)
    if stale:
        save_rooms()


def new_code() -> str:
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"  # no ambiguous characters
    while True:
        code = "".join(secrets.choice(alphabet) for _ in range(6))
        if code not in ROOMS:
            return code


# --------------------------------------------------------------------------- #
# Room helpers
# --------------------------------------------------------------------------- #
def clean_text(value, limit: int) -> str:
    text = str(value or "").strip()
    text = re.sub(r"\s+", " ", text)
    return text[:limit]


def make_player(name: str) -> dict:
    return {
        "id": secrets.token_urlsafe(9),
        "token": secrets.token_urlsafe(18),
        "name": clean_text(name, 24),
        "score": 0,
        "joinedAt": time.time(),
        "answers": {},
        "results": {},
        "completed": False,
    }


def player_answers(player: dict) -> dict[int, str]:
    """Normalize stored answers so int and string keys work after a JSON reload."""
    raw = player.get("answers") or {}
    answers = {}
    for index in range(QUESTION_COUNT):
        value = raw.get(index, raw.get(str(index)))
        if value in ("A", "B", "C", "D"):
            answers[index] = value
    return answers


def player_results(player: dict) -> dict[int, bool]:
    raw = player.get("results") or {}
    return {
        index: bool(raw.get(index, raw.get(str(index))))
        for index in range(QUESTION_COUNT)
    }


def finalize_room(room: dict) -> bool:
    """Score every player and close the room. Safe to call more than once."""
    if room.get("status") != "playing":
        return False
    for player in room["players"]:
        answers = player_answers(player)
        results = {}
        score = 0
        for index in range(QUESTION_COUNT):
            correct = answers.get(index) in CORRECT_KEYS[index]
            results[index] = correct
            if correct:
                score += 1
        player["answers"] = answers
        player["results"] = results
        player["score"] = score
        player["completed"] = True
    room["status"] = "finished"
    room["deadline"] = None
    room["finishedAt"] = time.time()
    return True


def finalize_if_due(room: dict) -> bool:
    deadline = room.get("deadline")
    if room.get("status") != "playing" or deadline is None:
        return False
    if time.time() < float(deadline):
        return False
    return finalize_room(room)


def snapshot(room: dict) -> dict:
    """Public-safe room state. Tokens and unrevealed answers are removed."""
    now = time.time()
    revealed = room["status"] == "finished"
    players = []
    for player in room["players"]:
        answers = player_answers(player)
        item = {
            "id": player["id"],
            "name": player["name"],
            "score": player["score"],
            "joinedAt": player["joinedAt"],
            "answeredCount": len(answers),
            "completed": bool(player.get("completed")),
        }
        if revealed:
            item["answers"] = {str(index): key for index, key in answers.items()}
            item["results"] = {str(index): value for index, value in player_results(player).items()}
        players.append(item)

    state = {
        "code": room["code"],
        "name": room["name"],
        "status": room["status"],
        "maxPlayers": room["maxPlayers"],
        "lang": "fr" if room.get("lang") == "fr" else "ar",
        "durationSeconds": int(room.get("durationSeconds", QUIZ_SECONDS)),
        "questionCount": QUESTION_COUNT,
        "deadline": room.get("deadline"),
        "createdAt": room["createdAt"],
        "players": players,
        "serverNow": now,
    }
    if room.get("hostPlayerId"):
        state["hostPlayerId"] = room["hostPlayerId"]
    if revealed:
        state["correctKeys"] = [sorted(keys) for keys in CORRECT_KEYS]
    return state


def state_frame(code: str) -> str:
    payload = json.dumps(
        {"type": "state", "room": snapshot(ROOMS[code])},
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return f"data: {payload}\n\n"


def broadcast(code: str) -> None:
    frame = state_frame(code)
    for q in list(SUBSCRIBERS.get(code, ())):
        try:
            q.put_nowait(frame)
        except queue.Full:
            pass


def commit(code: str) -> None:
    save_rooms()
    broadcast(code)


def error(message: str, status: int = 400) -> tuple[int, dict]:
    return status, {"ok": False, "error": message}


def handle_action(action: str, code: str, body: dict, query: dict) -> tuple[int, dict]:
    room = ROOMS.get(code)
    if not room:
        return error("غرفة غير موجودة أو منتهية الصلاحية.", 404)

    if finalize_if_due(room):
        save_rooms()
        broadcast(code)

    host_token = query.get("hostToken", [""])[0] or str(body.get("hostToken", ""))
    player_token = query.get("playerToken", [""])[0] or str(body.get("token", ""))
    is_host = secrets.compare_digest(host_token, room["hostToken"])

    if action == "join":
        if room["status"] != "lobby":
            return error("بدأت المسابقة بالفعل، لا يمكن الانضمام الآن.", 409)
        name = clean_text(body.get("name"), 24)
        if len(name) < 2:
            return error("اكتب اسمًا ظاهرًا من حرفين على الأقل.")
        limit = room["maxPlayers"]
        if limit is not None and len(room["players"]) >= limit:
            return error("الغرفة ممتلئة. جرّب غرفة أخرى.", 409)
        if any(p["name"].casefold() == name.casefold() for p in room["players"]):
            return error("هذا الاسم مستخدم بالفعل في الغرفة.", 409)
        player = make_player(name)
        room["players"].append(player)
        commit(code)
        return 200, {
            "ok": True,
            "playerId": player["id"],
            "token": player["token"],
            "room": snapshot(room),
        }

    if action == "start":
        if not is_host:
            return error("هذا التحكم خاص بالمضيف فقط.", 403)
        if room["status"] != "lobby":
            return error("المسابقة بدأت بالفعل.", 409)
        if len(room["players"]) < 1:
            return error("يجب أن ينضم لاعب واحد على الأقل قبل البدء.", 409)
        room["status"] = "playing"
        room["durationSeconds"] = QUIZ_SECONDS
        room["deadline"] = time.time() + QUIZ_SECONDS
        for p in room["players"]:
            p["answers"] = {}
            p["results"] = {}
            p["score"] = 0
            p["completed"] = False
        commit(code)
        return 200, {"ok": True, "room": snapshot(room)}

    if action == "answer":
        if room["status"] != "playing":
            return error("الإجابات مغلقة حاليًا.", 409)
        player = next((p for p in room["players"] if secrets.compare_digest(player_token, p["token"])), None)
        if not player and is_host and room.get("hostPlayerId"):
            player = next((p for p in room["players"] if p["id"] == room["hostPlayerId"]), None)
        if not player:
            return error("جلسة اللاعب غير صالحة، أعد الانضمام.", 403)
        if player.get("completed"):
            return error("تم إرسال إجاباتك بالفعل.", 409)
        try:
            index = int(body.get("questionIndex", -1))
        except (TypeError, ValueError):
            index = -1
        if not 0 <= index < QUESTION_COUNT:
            return error("رقم السؤال غير صالح.")
        answer = str(body.get("answer", "")).strip().upper()
        if answer not in ("A", "B", "C", "D"):
            return error("اختر إجابة صالحة.")
        answers = player_answers(player)
        answers[index] = answer
        player["answers"] = answers
        commit(code)
        return 200, {"ok": True, "room": snapshot(room)}

    if action == "submit":
        if room["status"] != "playing":
            return error("الإجابات مغلقة حاليًا.", 409)
        player = next((p for p in room["players"] if secrets.compare_digest(player_token, p["token"])), None)
        if not player and is_host and room.get("hostPlayerId"):
            player = next((p for p in room["players"] if p["id"] == room["hostPlayerId"]), None)
        if not player:
            return error("جلسة اللاعب غير صالحة، أعد الانضمام.", 403)
        if player.get("completed"):
            return error("تم إرسال إجاباتك بالفعل.", 409)
        if len(player_answers(player)) < QUESTION_COUNT:
            return error("أجب عن جميع الأسئلة السبعة قبل الإرسال.")
        player["answers"] = player_answers(player)
        player["completed"] = True
        if all(p.get("completed") for p in room["players"]):
            finalize_room(room)
        commit(code)
        return 200, {"ok": True, "room": snapshot(room)}

    return error("إجراء غير معروف.", 404)


# --------------------------------------------------------------------------- #
# HTTP
# --------------------------------------------------------------------------- #
class Handler(BaseHTTPRequestHandler):
    server_version = "SidaQuiz/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args) -> None:
        print(f"[{self.log_date_time_string()}] {fmt % args}", flush=True)

    def _send(self, status: int, payload, content_type: str = "application/json; charset=utf-8", extra=None) -> None:
        if isinstance(payload, (dict, list)):
            body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        elif isinstance(payload, str):
            body = payload.encode("utf-8")
        else:
            body = payload
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _send_error(self, message: str, status: int = 400) -> None:
        self._send(status, {"ok": False, "error": message})

    def _read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return {}
        if length <= 0 or length > 64_000:
            return {}
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            return data if isinstance(data, dict) else {}
        except Exception:
            return {}

    def _lan_urls(self) -> list[str]:
        results = []
        try:
            host = socket.gethostname()
            for address in sorted(set(socket.gethostbyname_ex(host)[2])):
                if not address.startswith("127.") and not address.startswith("169.254."):
                    results.append(f"http://{address}:{PORT}")
        except Exception:
            pass
        return results[:4]

    def _serve_static(self, path: str) -> None:
        path = unquote(path.split("?", 1)[0])
        if path in ("/", ""):
            path = "/index.html"
        candidate = (PUBLIC / path.lstrip("/")).resolve()
        try:
            candidate.relative_to(PUBLIC.resolve())
        except ValueError:
            self._send_error("مسار غير صالح.", HTTPStatus.FORBIDDEN)
            return
        if not candidate.is_file():
            # SPA fallback for extension-less routes.
            if "." not in Path(path).name:
                candidate = PUBLIC / "index.html"
            else:
                self._send_error("الملف غير موجود.", HTTPStatus.NOT_FOUND)
                return
        types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".mjs": "text/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".png": "image/png",
            ".webp": "image/webp",
            ".ico": "image/x-icon",
            ".woff2": "font/woff2",
        }
        suffix = candidate.suffix.lower()
        try:
            body = candidate.read_bytes()
        except OSError:
            self._send_error("تعذر قراءة الملف.", HTTPStatus.INTERNAL_SERVER_ERROR)
            return
        self._send(200, body, types.get(suffix, "application/octet-stream"))

    def do_GET(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)

        with LOCK:
            prune_rooms()

        if path == "/api/health":
            self._send(200, {
                "ok": True,
                "questionCount": QUESTION_COUNT,
                "publicBaseUrl": PUBLIC_BASE_URL,
                "lanUrls": self._lan_urls(),
            })
            return

        if path == "/api/config":
            self._send(200, {
                "questionCount": QUESTION_COUNT,
                "publicBaseUrl": PUBLIC_BASE_URL,
                "lanUrls": self._lan_urls(),
            })
            return

        match = re.fullmatch(r"/api/room/([A-Z0-9]{6})", path)
        if match:
            with LOCK:
                room = ROOMS.get(match.group(1))
                if not room:
                    self._send_error("غرفة غير موجودة أو منتهية الصلاحية.", 404)
                    return
                if finalize_if_due(room):
                    save_rooms()
                    broadcast(room["code"])
                self._send(200, {"ok": True, "room": snapshot(room)})
            return

        match = re.fullmatch(r"/api/room/([A-Z0-9]{6})/events", path)
        if match:
            self._stream(match.group(1))
            return

        if path.startswith("/api/"):
            self._send_error("مسار غير معروف.", 404)
            return

        self._serve_static(path)

    def do_POST(self) -> None:  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        query = parse_qs(parsed.query)
        body = self._read_json()

        with LOCK:
            prune_rooms()

            if path == "/api/room":
                name = clean_text(body.get("name"), 60)
                if len(name) < 2:
                    self._send_error("اكتب اسم الغرفة من حرفين على الأقل.")
                    return
                limit = body.get("maxPlayers")
                if limit in ("unlimited", "0", 0, None, ""):
                    limit = None
                else:
                    try:
                        limit = int(limit)
                    except (TypeError, ValueError):
                        self._send_error("عدد اللاعبين غير صالح.")
                        return
                if limit not in ALLOWED_LIMITS:
                    self._send_error("عدد اللاعبين يجب أن يكون 2 أو 4 أو 8 أو 16 أو غير محدود.")
                    return
                code = new_code()
                room = {
                    "code": code,
                    "name": name,
                    "hostToken": secrets.token_urlsafe(24),
                    "maxPlayers": limit,
                    "lang": "fr" if body.get("lang") == "fr" else "ar",
                    "durationSeconds": QUIZ_SECONDS,
                    "status": "lobby",
                    "deadline": None,
                    "createdAt": time.time(),
                    "players": [],
                }
                host_player = None
                if body.get("hostPlays"):
                    host_name = clean_text(body.get("hostName"), 24) or "المضيف"
                    host_player = make_player(host_name)
                    room["players"].append(host_player)
                    room["hostPlayerId"] = host_player["id"]
                ROOMS[code] = room
                save_rooms()
                payload = {
                    "ok": True,
                    "code": code,
                    "hostToken": room["hostToken"],
                    "room": snapshot(room),
                }
                if host_player:
                    payload["playerId"] = host_player["id"]
                    payload["token"] = host_player["token"]
                self._send(200, payload)
                return

            match = re.fullmatch(r"/api/room/([A-Z0-9]{6})/([a-z]+)", path)
            if match:
                status, payload = handle_action(match.group(2), match.group(1), body, query)
                self._send(status, payload)
                return

        self._send_error("مسار غير معروف.", 404)

    def _stream(self, code: str) -> None:
        with LOCK:
            if code not in ROOMS:
                self._send_error("غرفة غير موجودة أو منتهية الصلاحية.", 404)
                return
            if finalize_if_due(ROOMS[code]):
                save_rooms()
                broadcast(code)
            q: queue.Queue = queue.Queue(maxsize=64)
            SUBSCRIBERS.setdefault(code, set()).add(q)
            initial = state_frame(code)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("Connection", "keep-alive")
        # Chunked encoding lets reverse proxies and CDNs forward each frame at once
        # instead of buffering the whole (never-ending) response.
        self.send_header("Transfer-Encoding", "chunked")
        self.send_header("X-Accel-Buffering", "no")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()

        def write_chunk(data: bytes) -> None:
            if data:
                self.wfile.write(b"%X\r\n%s\r\n" % (len(data), data))

        try:
            write_chunk(f"retry: 1500\n\n{initial}".encode("utf-8"))
            self.wfile.flush()
            while True:
                try:
                    event = q.get(timeout=12)
                    write_chunk(event.encode("utf-8"))
                except queue.Empty:
                    write_chunk(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        finally:
            self.close_connection = True
            with LOCK:
                SUBSCRIBERS.get(code, set()).discard(q)


def watch_deadlines() -> None:
    """Close rooms whose five-minute window has ended, even with no requests."""
    while True:
        time.sleep(1)
        changed = []
        with LOCK:
            for code, room in ROOMS.items():
                if finalize_if_due(room):
                    changed.append(code)
            if changed:
                save_rooms()
        for code in changed:
            broadcast(code)


def main() -> None:
    load_rooms()
    with LOCK:
        prune_rooms()
    threading.Thread(target=watch_deadlines, daemon=True).start()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    server.daemon_threads = True
    print("=" * 58, flush=True)
    print("  مسابقة التوعية الصحية التفاعلية", flush=True)
    print("=" * 58, flush=True)
    print(f"  Local:   http://127.0.0.1:{PORT}", flush=True)
    lan = []
    try:
        for address in sorted(set(socket.gethostbyname_ex(socket.gethostname())[2])):
            if not address.startswith("127.") and not address.startswith("169.254."):
                lan.append(f"http://{address}:{PORT}")
    except Exception:
        pass
    for url in lan[:4]:
        print(f"  Network: {url}   <-- scan this from a phone on the same Wi-Fi", flush=True)
    if PUBLIC_BASE_URL:
        print(f"  Public:  {PUBLIC_BASE_URL}   <-- used in the QR code", flush=True)
    else:
        print("  QR link: current browser origin (set PUBLIC_BASE_URL when publishing)", flush=True)
    print("  Press Ctrl+C to stop.", flush=True)
    print("=" * 58, flush=True)
    if os.environ.get("OPEN_BROWSER", "").strip().lower() in ("1", "true", "yes"):
        browser_url = f"http://127.0.0.1:{PORT}"
        threading.Timer(0.7, lambda: webbrowser.open(browser_url, new=2)).start()
    try:
        server.serve_forever(poll_interval=0.4)
    except KeyboardInterrupt:
        print("\nServer stopped.", flush=True)
    finally:
        server.server_close()
        with LOCK:
            save_rooms()


if __name__ == "__main__":
    sys.exit(main())
