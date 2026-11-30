"""End-to-end API smoke test using only the Python standard library."""
import json
import sys
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3000"
CORRECT = ["C", "C", "A", "C", "A", "A", "B"]
WRONG = ["A", "D", "D", "A", "B", "B", "A"]


def call(path, method="GET", body=None):
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        BASE + path,
        data=data,
        method=method,
        headers={"Content-Type": "application/json"} if data else {},
    )
    try:
        with urllib.request.urlopen(request, timeout=5) as response:
            return response.status, json.loads(response.read().decode())
    except urllib.error.HTTPError as exc:
        return exc.code, json.loads(exc.read().decode())


def check(label, condition):
    print(("PASS " if condition else "FAIL ") + label)
    if not condition:
        raise SystemExit(1)


def answer_all(code, keys, token=None, host=None):
    for index, key in enumerate(keys):
        body = {"questionIndex": index, "answer": key}
        if token:
            body["token"] = token
        if host:
            body["hostToken"] = host
        status, payload = call(f"/api/room/{code}/answer", "POST", body)
        check(f"answer {index + 1} stored", status == 200)


def main():
    status, health = call("/api/health")
    check("health endpoint", status == 200 and health["questionCount"] == 7)

    with urllib.request.urlopen(BASE + "/", timeout=5) as response:
        check("homepage served", response.status == 200)
    with urllib.request.urlopen(BASE + "/", timeout=5) as response:
        html = response.read().decode()
    check("single page includes all screens", all(f"screen-{name}" in html for name in
          ["menu", "create", "join", "lobby", "question", "final"]))

    status, created = call("/api/room", "POST", {
        "name": "اختبار التوعية",
        "maxPlayers": 2,
    })
    check("room created", status == 200 and created["ok"])
    code = created["code"]
    host = created["hostToken"]
    check("host token returned", len(host) > 10)
    check("six character code", len(code) == 6 and code.isalnum())
    check("five minute window configured", created["room"]["durationSeconds"] == 300)

    status, no_start = call(f"/api/room/{code}/start", "POST", {"hostToken": host})
    check("cannot start without players", status == 409)

    status, joined = call(f"/api/room/{code}/join", "POST", {"name": "علي"})
    check("first player joined", status == 200 and joined["ok"])
    p1 = joined["token"]
    p1_id = joined["playerId"]
    status, joined2 = call(f"/api/room/{code}/join", "POST", {"name": "سارة"})
    check("second player joined", status == 200)
    p2 = joined2["token"]
    p2_id = joined2["playerId"]
    status, full = call(f"/api/room/{code}/join", "POST", {"name": "ثالث"})
    check("capacity enforced", status == 409)

    status, started = call(f"/api/room/{code}/start", "POST", {"hostToken": host})
    room = started["room"]
    check("host started game", status == 200 and room["status"] == "playing")
    check("one shared deadline", 280 <= room["deadline"] - room["serverNow"] <= 300)
    check("correct answers hidden before finish", "correctKeys" not in room)

    answer_all(code, CORRECT, token=p1)
    answer_all(code, WRONG, token=p2)

    status, partial = call(f"/api/room/{code}")
    room = partial["room"]
    check("game keeps running until everyone submits", room["status"] == "playing")
    check("all seven answers counted for first player",
          next(p for p in room["players"] if p["id"] == p1_id)["answeredCount"] == 7)
    check("answers stay hidden while playing",
          all("answers" not in p for p in room["players"]))

    status, submitted = call(f"/api/room/{code}/submit", "POST", {"token": p1})
    check("first player submitted", status == 200)
    check("room waits for second player", submitted["room"]["status"] == "playing")
    check("first player marked complete",
          next(p for p in submitted["room"]["players"] if p["id"] == p1_id)["completed"] is True)

    status, submitted2 = call(f"/api/room/{code}/submit", "POST", {"token": p2})
    check("last player submission finishes room", status == 200 and submitted2["room"]["status"] == "finished")
    scores = {p["name"]: p["score"] for p in submitted2["room"]["players"]}
    check("correct player scored 7", scores["علي"] == 7)
    check("wrong player scored 0", scores["سارة"] == 0)
    check("correct keys revealed after finish", submitted2["room"]["correctKeys"][0] == ["C", "D"])
    check("answers revealed after finish",
          all("answers" in p for p in submitted2["room"]["players"]))
    check("deadline cleared", submitted2["room"]["deadline"] is None)

    status, duplicate = call(f"/api/room/{code}/submit", "POST", {"token": p1})
    check("duplicate submission rejected", status == 409)
    status, late_join = call(f"/api/room/{code}/join", "POST", {"name": "متأخر"})
    check("cannot join finished game", status == 409)

    # Host-as-player mode
    status, host_room = call("/api/room", "POST", {
        "name": "غرفة المضيف اللاعب",
        "maxPlayers": "4",
        "hostPlays": True,
        "hostName": "المضيف اللاعب",
    })
    check("host-player room created", status == 200 and host_room["ok"])
    host_code = host_room["code"]
    check("host player token returned", bool(host_room.get("token")) and bool(host_room.get("playerId")))
    check("host player listed", host_room["room"]["players"][0]["name"] == "المضيف اللاعب")
    check("host player id exposed", host_room["room"]["hostPlayerId"] == host_room["playerId"])

    status, started = call(f"/api/room/{host_code}/start", "POST", {"hostToken": host_room["hostToken"]})
    check("host-player game started", status == 200 and started["room"]["status"] == "playing")

    answer_all(host_code, CORRECT, host=host_room["hostToken"])
    status, host_submitted = call(f"/api/room/{host_code}/submit", "POST", {
        "hostToken": host_room["hostToken"],
    })
    check("host-player submission finishes room",
          status == 200 and host_submitted["room"]["status"] == "finished")
    check("host player scored", host_submitted["room"]["players"][0]["score"] == 7)

    print("\nAll smoke tests passed.")


if __name__ == "__main__":
    main()
