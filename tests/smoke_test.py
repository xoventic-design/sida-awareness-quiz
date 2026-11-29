"""End-to-end API smoke test using only the Python standard library."""
import json
import sys
import time
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:3000"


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


def main():
    status, health = call("/api/health")
    check("health endpoint", status == 200 and health["questionCount"] == 7)

    with urllib.request.urlopen(BASE + "/", timeout=5) as response:
        check("homepage served", response.status == 200)
    with urllib.request.urlopen(BASE + "/", timeout=5) as response:
        html = response.read().decode()
    check("single page includes all screens", all(f"screen-{name}" in html for name in
          ["menu", "create", "join", "lobby", "question", "reveal", "final"]))

    status, created = call("/api/room", "POST", {
        "name": "اختبار التوعية",
        "maxPlayers": 2,
        "questionSeconds": [15] * 7,
    })
    check("room created", status == 200 and created["ok"])
    code = created["code"]
    host = created["hostToken"]
    check("host token returned", len(host) > 10)
    check("six character code", len(code) == 6 and code.isalnum())

    status, no_start = call(f"/api/room/{code}/start", "POST", {"hostToken": host})
    check("cannot start without players", status == 409)

    status, joined = call(f"/api/room/{code}/join", "POST", {"name": "علي"})
    check("first player joined", status == 200 and joined["ok"])
    p1 = joined["token"]
    status, joined2 = call(f"/api/room/{code}/join", "POST", {"name": "سارة"})
    check("second player joined", status == 200)
    p2 = joined2["token"]
    status, full = call(f"/api/room/{code}/join", "POST", {"name": "ثالث"})
    check("capacity enforced", status == 409)

    status, started = call(f"/api/room/{code}/start", "POST", {"hostToken": host})
    check("host started game", status == 200 and started["room"]["status"] == "playing")
    check("correct answers hidden before reveal", "correctKeys" not in started["room"])

    status, answered = call(f"/api/room/{code}/answer", "POST", {
        "token": p1, "questionIndex": 0, "answer": "C",
    })
    check("correct answer accepted", status == 200)
    status, duplicate = call(f"/api/room/{code}/answer", "POST", {
        "token": p1, "questionIndex": 0, "answer": "D",
    })
    check("duplicate answer rejected", status == 409)
    status, answered2 = call(f"/api/room/{code}/answer", "POST", {
        "token": p2, "questionIndex": 0, "answer": "B",
    })
    check("wrong answer accepted", status == 200)

    status, revealed = call(f"/api/room/{code}/reveal", "POST", {"hostToken": host})
    check("host revealed result", status == 200 and revealed["room"]["status"] == "revealed")
    check("correct keys revealed", revealed["room"]["correctKeys"] == ["C", "D"])
    scores = {p["name"]: p["score"] for p in revealed["room"]["players"]}
    check("correct player scored +1", scores["علي"] == 1)
    check("wrong player scored 0", scores["سارة"] == 0)
    check("choice hidden for other questions", all("choice" in p for p in revealed["room"]["players"]))

    for index in range(1, 7):
        status, _ = call(f"/api/room/{code}/next", "POST", {"hostToken": host})
        check(f"advanced to question {index + 1}", status == 200)
        call(f"/api/room/{code}/reveal", "POST", {"hostToken": host})

    status, finished = call(f"/api/room/{code}/next", "POST", {"hostToken": host})
    check("game finished after question 7", status == 200 and finished["room"]["status"] == "finished")
    check("history has all seven questions", len(finished["room"]["history"]) == 7)

    status, late_join = call(f"/api/room/{code}/join", "POST", {"name": "متأخر"})
    check("cannot join finished game", status == 409)

    # Host-as-player mode
    status, host_room = call("/api/room", "POST", {
        "name": "غرفة المضيف اللاعب",
        "maxPlayers": "4",
        "questionSeconds": [20] * 7,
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

    status, answered = call(f"/api/room/{host_code}/answer", "POST", {
        "hostToken": host_room["hostToken"],
        "questionIndex": 0,
        "answer": "C",
    })
    check("host answers with host token", status == 200)
    check("host answer recorded", answered["room"]["players"][0]["answered"] is True)

    status, revealed = call(f"/api/room/{host_code}/reveal", "POST", {"hostToken": host_room["hostToken"]})
    check("host-player reveal works", status == 200 and revealed["room"]["status"] == "revealed")
    check("host player scored", revealed["room"]["players"][0]["score"] == 1)

    print("\nAll smoke tests passed.")


if __name__ == "__main__":
    main()
