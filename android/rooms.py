"""Exercise a real Go process through adb reverse and Android's native controls."""
import json
import os
import re
import socket
import subprocess
import time
import urllib.request
from xml.etree import ElementTree


def call(path, token=None, method="POST"):
    request = urllib.request.Request("http://127.0.0.1:8080" + path, method=method)
    if token:
        request.add_header("Authorization", "Bearer " + token)
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)


def check_room(adb, tap, tap_pixels, screen, wait_for, foreground, executable):
    def find(pattern, attribute="text", limit=16):
        deadline = time.monotonic() + limit
        labels = []
        while time.monotonic() < deadline:
            foreground()
            if "com.cocos.game.RoomActivity" not in adb("shell", "dumpsys", "activity", "top"):
                raise RuntimeError("Room is no longer visible. Stopping without further input.")
            dump = adb("exec-out", "uiautomator", "dump", "/dev/tty", check=False)
            if "<hierarchy" not in dump or "</hierarchy>" not in dump:
                time.sleep(0.4)
                continue
            tree = ElementTree.fromstring(dump[dump.index("<hierarchy"):dump.index("</hierarchy>") + 12])
            labels.clear()
            for node in tree.iter("node"):
                label = node.get("text") or ""
                if label:
                    labels.append(label)
                if re.fullmatch(pattern, node.get(attribute) or ""):
                    return node
            time.sleep(.35)
        raise AssertionError(f"Missing native control {pattern}, visible labels: {labels}")

    def press(pattern, attribute="text"):
        node = find(pattern, attribute)
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
        if not re.search(r"mCurrentFocus=.*com\.cocos\.game\.RoomActivity", adb("shell", "dumpsys", "window")):
            raise RuntimeError("Room no longer has focus. Stopping without further input.")
        tap_pixels((x1 + x2) // 2, (y1 + y2) // 2)

    if "tcp:8080" in adb("reverse", "--list"):
        raise RuntimeError("An existing port mapping uses 8080. Nothing was changed.")
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 8080))
    added = False
    env = dict(os.environ, HOST="127.0.0.1", PORT="8080")
    with subprocess.Popen([executable], env=env, creationflags=subprocess.CREATE_NO_WINDOW) as process:
        try:
            adb("reverse", "--no-rebind", "tcp:8080", "tcp:8080")
            added = True
            assert process.poll() is None
            assert call("/health", method="GET") == {"status": "ok"}
            tap(1133, 51)
            wait_for("Native waiting room ready")
            find("创建房间")
            screen("05-room")
            press("创建房间")
            wait_for("Room seats=1 ready=false")
            code = re.search(r"[0-9]{6}", find(r"房号\s+[0-9]{6}").get("text"))[0]
            guest = call("/v1/guests")["token"]
            path = "/v1/rooms/"
            view = call(path + code, guest, "GET")
            assert view["mySeat"] is None and len(view["seats"]) == 1
            base = path + view["roomId"] + "/"
            assert call(base + "join", guest)["mySeat"] == 1
            wait_for("Room seats=2 ready=false")
            screen("06-seats")
            press("添加电脑")
            wait_for("Room seats=3 ready=false")
            view = call(base + "ready", guest)
            assert view["canStart"] and view["seats"][2]["computer"]
            wait_for("Room seats=3 ready=true")
            find("全员已准备.*")
            screen("07-host")
            press("移除电脑")
            find("添加电脑")
            assert len(call(path + code, guest, "GET")["seats"]) == 2
            press("离开房间")
            find("创建房间")
            promoted = call(path + code, guest, "GET")
            assert promoted["mySeat"] == 0 and len(promoted["seats"]) == 1
            # Now use the very same phone as a guest. Enter all six digits, including zeros.
            press(r"android\.widget\.EditText", "class")
            foreground()
            adb("shell", "input", "text", code)
            if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
                foreground()
                adb("shell", "input", "keyevent", "KEYCODE_BACK")
            press("查看房间")
            press("确认加入")
            find("准备")
            assert call(base + "add-bot", guest)["canStart"] is False
            find("还在等好友准备")
            press("准备")
            find("全员已准备.*")
            assert call(path + code, guest, "GET")["canStart"]
            screen("08-guest")
            press("取消准备")
            find("准备")
            assert not call(path + code, guest, "GET")["canStart"]
            press("离开房间")
            find("创建房间")
            press(".*回牌桌")
            time.sleep(2)
            tap(410, 444)
            tap(112, 590)
            screen("09-back")
            print("Android to Go OK: create, guest joins, fill, ready, remove, transfer, preview, join, unready, leave.")
        finally:
            process.terminate()
            if added:
                adb("reverse", "--remove", "tcp:8080", check=False)
