"""Exercise the packaged, running server with two independent guests."""
import json
import urllib.request


def call(path, token=None, method="POST"):
    req = urllib.request.Request("http://127.0.0.1:8080" + path, method=method)
    if token:
        req.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(req, timeout=5) as res:
        return json.load(res)


assert call("/health", method="GET") == {"status": "ok"}
host = call("/v1/guests")["token"]
friend = call("/v1/guests")["token"]
room = call("/v1/rooms", host)
lookup = "/v1/rooms/" + room["code"]
assert len(room["code"]) == 6
preview = call(lookup, friend, "GET")
assert preview["mySeat"] is None
base = "/v1/rooms/" + preview["roomId"]
assert call(base + "/join", friend)["mySeat"] == 1
assert not call(base + "/add-bot", host)["canStart"]
assert call(base + "/ready", friend)["canStart"]
view = call(lookup, host, "GET")
assert view["mySeat"] == 0 and view["canStart"]
assert [seat["computer"] for seat in view["seats"]] == [False, False, True]
print("Packaged server OK: two human seats, one computer, ready to start.")
