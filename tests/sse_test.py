"""Verify that a room state change is pushed to SSE subscribers."""
import json
import threading
import time
import urllib.request

BASE = "http://127.0.0.1:3000"


def post(path, body):
    request = urllib.request.Request(
        BASE + path,
        data=json.dumps(body).encode(),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.loads(response.read().decode())


def get(path):
    with urllib.request.urlopen(BASE + path, timeout=5) as response:
        return json.loads(response.read().decode())


created = post("/api/room", {"name": "SSE test", "maxPlayers": 2, "questionSeconds": [60] * 7})
code = created["code"]
host = created["hostToken"]

received = []
stop = threading.Event()


def listen():
    request = urllib.request.Request(f"{BASE}/api/room/{code}/events")
    with urllib.request.urlopen(request, timeout=10) as response:
        for raw in response:
            line = raw.decode().strip()
            if line.startswith("data: "):
                payload = json.loads(line[6:])
                received.append(payload["room"]["status"])
                if payload["room"]["status"] == "playing":
                    break
            if stop.is_set():
                break


thread = threading.Thread(target=listen, daemon=True)
thread.start()
time.sleep(0.4)
post(f"/api/room/{code}/join", {"name": "Test"})
post(f"/api/room/{code}/start?hostToken={host}", {})
thread.join(timeout=8)
print("SSE statuses received:", received)
assert "playing" in received, received
print("PASS SSE broadcast")
