"""Exercise the built NestJS server through adb reverse and the native Android client."""
from contextlib import ExitStack
import json
import os
from pathlib import Path
import re
import secrets
import socket
import subprocess
import time
import urllib.error
import urllib.request
from xml.etree import ElementTree


def call(path, token=None, method="POST", body=None):
    request = urllib.request.Request("http://127.0.0.1:8080" + path, method=method,
                                     data=None if body is None else json.dumps(body).encode("utf-8"))
    if body is not None:
        request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", "Bearer " + token)
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=5) as response:
        return json.load(response)


def check_room(adb, tap, tap_pixels, screen, wait_for, foreground, play_live, lobby_tap,
               restart_app=None, *, existing_server=False):
    def focused_room():
        foreground()
        if not re.search(r"mCurrentFocus=.*com\.cocos\.game\.RoomActivity", adb("shell", "dumpsys", "window")):
            raise RuntimeError("Room no longer has focus. Stopping without further input.")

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
                if label and node.get("class") != "android.widget.EditText" and node.get("password") != "true":
                    labels.append(label)
                if re.fullmatch(pattern, node.get(attribute) or ""):
                    return node
            time.sleep(.35)
        raise AssertionError(f"Missing native control {pattern}, visible labels: {labels}")

    def press(pattern, attribute="text"):
        node = find(pattern, attribute)
        x1, y1, x2, y2 = map(int, re.findall(r"\d+", node.get("bounds")))
        focused_room()
        tap_pixels((x1 + x2) // 2, (y1 + y2) // 2)

    def fill(pattern, value, attribute="content-desc"):
        press(pattern, attribute)
        focused_room()
        try:
            adb("shell", "input", "text", value)
        except subprocess.SubprocessError:
            # adb exceptions include their arguments, including the disposable password.
            raise RuntimeError("Could not type into the native field.") from None
        if "mInputShown=true" in adb("shell", "dumpsys", "input_method"):
            focused_room()
            adb("shell", "input", "keyevent", "KEYCODE_BACK")
        time.sleep(.4)

    server = Path(__file__).resolve().parents[1] / "backend/dist/main.js"
    routes = adb("reverse", "--list")
    if existing_server:
        if not any(line.split()[-2:] == ["tcp:8080", "tcp:8080"] for line in routes.splitlines()):
            raise RuntimeError("Expected a pre-existing 8080 to 8080 mapping on this test device.")
        if call("/health", method="GET").get("status") != "ok":
            raise RuntimeError("The existing test server is not ready.")
    else:
        if not os.environ.get("DATABASE_URL") or not server.is_file():
            raise RuntimeError("Build backend/dist and set DATABASE_URL to the PostgreSQL test database.")
        if "tcp:8080" in routes:
            raise RuntimeError("An existing port mapping uses 8080. Nothing was changed.")
        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 8080))
    added = False
    env = dict(os.environ, HOST="127.0.0.1", PORT="8080")
    with ExitStack() as processes:
        def start():
            child = processes.enter_context(subprocess.Popen(
                ["node", server], env=env, cwd=server.parent.parent,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)))
            processes.callback(child.terminate)
            deadline = time.monotonic() + 25
            while True:
                if child.poll() is not None:
                    raise RuntimeError("NestJS stopped before the test began.")
                try:
                    if call("/health", method="GET").get("status") == "ok":
                        return child
                except (urllib.error.URLError, TimeoutError, ConnectionError):
                    pass
                if time.monotonic() >= deadline:
                    raise RuntimeError("NestJS did not become ready in time.")
                time.sleep(.4)

        def interrupt_service():
            assert not existing_server and process is not None
            foreground()
            process.terminate()
            process.wait(timeout=10)
            time.sleep(2)
            screen("09-reconnecting")
            start()
            time.sleep(4)
            screen("09-restored")
            print("Restarted NestJS during the phone's turn. Checking that play can continue.", flush=True)

        process = None if existing_server else start()
        try:
            if not existing_server:
                adb("reverse", "--no-rebind", "tcp:8080", "tcp:8080")
                added = True
            lobby_tap("好友房")
            wait_for("Native waiting room ready")
            username, password = "app_" + secrets.token_hex(4), secrets.token_hex(10)
            find("登录")
            screen("05-login")
            press("登录")
            find("请输入用户名")
            screen("05-username-error")
            press("显示密码", "content-desc")
            press("隐藏密码", "content-desc")
            press("注册账号")
            find("创建账号")
            screen("05-register")
            fill("用户名", username)
            press("创建账号")
            find("请输入密码")
            press("返回登录")
            assert find("用户名", "content-desc").get("text") == username
            press("注册账号")
            assert find("用户名", "content-desc").get("text") == username
            fill("密码", password)
            press("创建账号")
            find("欢迎，" + username)
            press("退出登录")
            find("登录")
            fill("用户名", username)
            fill("密码", password)
            press("登录")
            find("欢迎，" + username)
            find("创建房间")
            screen("05-room")
            press("创建房间")
            wait_for("Room seats=1 ready=false")
            code = re.search(r"[0-9]{6}", find(r"房号\s+[0-9]{6}").get("text"))[0]
            # Opening the lobby again must recover our seat through /auth/me and /rooms/current.
            if restart_app:
                restart_app("account-before-restart")
            else:
                press(".*回大厅")
                time.sleep(1)
            lobby_tap("好友房")
            find(r"房号\s+" + code)
            if restart_app:
                screen("05-recovered-seat")
                print("Cold start restored the account and original seat.", flush=True)
            guest = call("/v1/auth/register", body={
                "username": "pal_" + secrets.token_hex(4), "password": secrets.token_hex(10)
            })["token"]
            path = "/v1/rooms/"
            view = call(path + code, guest, "GET")
            assert view["mySeat"] is None and len(view["seats"]) == 1
            assert view["seats"][0]["username"] == username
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
            # Enter all six digits including leading zeros and join the promoted owner.
            fill(r"android\.widget\.EditText", code, "class")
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
            call(base + "leave", guest)
            call("/v1/auth/logout", guest)
            press("创建房间")
            press("添加电脑")
            find("还缺 1 人.*")
            press("添加电脑")
            find("全员已准备.*")
            screen("08-ready")
            press("开始游戏")
            try:
                wait_for("[Rongxia] live bid", 4)
            except AssertionError:
                wait_for("[Rongxia] live play")
            time.sleep(.8)
            screen("09-live")
            print("Android to NestJS OK: registration, logout, login, recovery, rooms, transfer, readiness, live table.",
                  flush=True)
            if restart_app:
                tap(952, 51)
                wait_for("[Rongxia] lobby resumed")
                lobby_tap("好友房")
                time.sleep(1.6)
                screen("09-back-at-table")
            play_live(interrupt_service if restart_app and not existing_server else None)
            find("开始游戏")
            press("离开房间")
            press("退出登录")
            find("登录")
            if restart_app:
                restart_app("live-before-logout-restart")
                lobby_tap("好友房")
                find("登录")
                screen("12-logged-out")
                print("Logout survived a cold start.", flush=True)
            press(".*回大厅")
            time.sleep(1)
        finally:
            if added:
                adb("reverse", "--remove", "tcp:8080", check=False)
