"""Run against the one existing, running instance named exactly MuMu安卓设备.

Run from the repository root on Windows with the CI artifacts under out/.
Use --cards-only to test the default, audible drill without a backend.
Add --classic for an offline game and --release for the locally signed APK.
Add --rules for every illustrated rules page, --settings for the preference sheet.
Otherwise build backend/dist and set DATABASE_URL to a dedicated PostgreSQL test database.
Add --recovery to cold-restart the test package and restart the test backend mid-deal.
Use --existing-server to test an already forwarded local development server without restarting it.
This script never creates, clones, starts, or reconfigures an emulator.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import time
from xml.etree import ElementTree

from rooms import check_room

package = "io.github.hdppppppp.doudizhu"
activity = "com.cocos.game.RongxiaActivity"
name = "MuMu安卓设备"
mumu = Path(os.environ.get("MUMU_HOME", r"C:\Program Files\Netease\MuMu\nx_main"))
out = Path("out/mumu")
out.mkdir(parents=True, exist_ok=True)


def device():
    raw = subprocess.check_output([mumu / "MuMuManager.exe", "info", "-v", "all"], timeout=15)
    listing = json.loads(raw.decode("utf-8-sig"))
    matches = [vm for vm in listing.values() if vm.get("name") == name]
    if len(matches) != 1 or not matches[0].get("is_android_started"):
        raise RuntimeError("Exactly one running instance with the exact required name is needed.")
    chosen = matches[0]
    if chosen.get("adb_host_ip") != "127.0.0.1" or not isinstance(chosen.get("adb_port"), int):
        raise RuntimeError("No local endpoint for the required device.")
    return chosen["index"], chosen["pid"], "127.0.0.1:" + str(chosen["adb_port"])


def checked_file(file):
    expected = {row.split()[1]: row.split()[0] for row in
                (file.parent / "SHA256SUMS").read_text(encoding="utf-8-sig").splitlines()}
    if hashlib.sha256(file.read_bytes()).hexdigest() != expected[file.name]:
        raise RuntimeError("Checksum mismatch for " + file.name)
    return file


def adb(*args, binary=False, check=True):
    if device() != target:
        raise RuntimeError("The selected MuMu device changed. Stopping.")
    result = subprocess.run([mumu / "adb.exe", "-s", target[2], *map(str, args)],
                            stdout=subprocess.PIPE, check=check, timeout=45)
    return result.stdout if binary else result.stdout.decode("utf-8", "replace").strip()


def foreground():
    info = adb("shell", "dumpsys", "window", "windows")
    if not re.search(r"mCurrentFocus=.*" + re.escape(package) + "/", info):
        info = adb("shell", "dumpsys", "window")
        if not re.search(r"mCurrentFocus=.*" + re.escape(package) + "/", info):
            raise RuntimeError("Rongxia is not in the foreground. Stopping before input.")


def before_launch():
    """Installing may return the device to the launcher. Never cover another app."""
    home = adb("shell", "cmd", "package", "resolve-activity", "--brief", "-a",
               "android.intent.action.MAIN", "-c", "android.intent.category.HOME").splitlines()[-1].split("/")[0]
    window = adb("shell", "dumpsys", "window")
    current = next((line for line in window.splitlines() if "mCurrentFocus=" in line), "")
    if package + "/" not in current and not (home and home + "/" in current):
        raise RuntimeError("Another screen is active. Stopping before installation or launch.")


def screen(label):
    foreground()
    data = adb("exec-out", "screencap", "-p", binary=True)
    foreground()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise RuntimeError("No valid game frame")
    (out / (label + ".png")).write_bytes(data)
    return struct.unpack(">II", data[16:24])


def logs():
    return adb("logcat", "-d", "--pid=" + pid, "-v", "brief", check=False)


def wait_for(message, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        log = logs()
        if message in log:
            print(message, flush=True)
            return
        if "FATAL EXCEPTION" in log or "Fatal signal" in log:
            break
        time.sleep(.4)
    raise AssertionError("Android log missing " + message)


def tap_pixels(x, y):
    foreground()
    adb("shell", "input", "tap", x, y)
    time.sleep(.65)


def point(x, y):
    return round(width / 2 + (x - 640) * scale), round(height / 2 + (y - 360) * scale)


def tap(x, y):
    tap_pixels(*point(x, y))


def table_tap(x, y):
    if not re.search(r"mCurrentFocus=.*" + re.escape(package + "/" + activity),
                     adb("shell", "dumpsys", "window")):
        raise RuntimeError("Cocos table no longer in front. Stopping.")
    tap(x, y)


def lobby_controls():
    deadline = time.monotonic() + 12
    while time.monotonic() < deadline:
        foreground()
        # An uncompressed dump also exposes NO_HIDE_DESCENDANTS behind
        # modal views. Exercise the same actionable tree as a screen reader.
        raw = adb("exec-out", "uiautomator", "dump", "--compressed", "/dev/tty", check=False)
        if "<hierarchy" not in raw or "</hierarchy>" not in raw:
            time.sleep(.4)
            continue
        tree = ElementTree.fromstring(raw[raw.index("<hierarchy"):raw.index("</hierarchy>") + 12])
        nodes = [n for n in tree.iter("node") if n.get("package") == package]
        if nodes:
            return nodes
    raise AssertionError("No Android game controls")


def lobby_tap(label):
    # Native controls adapt to cutouts independently from the Cocos board.
    deadline = time.monotonic() + 18
    while time.monotonic() < deadline:
        candidates = [n for n in lobby_controls()
                      if n.get("content-desc") == label and n.get("clickable") == "true"
                      and n.get("enabled") == "true"]
        if len(candidates) == 1:
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", candidates[0].get("bounds")))
            if not re.search(r"mCurrentFocus=.*" + re.escape(package + "/" + activity),
                             adb("shell", "dumpsys", "window")):
                raise RuntimeError("Lobby no longer has focus.")
            tap_pixels((x1 + x2) // 2, (y1 + y2) // 2)
            return
        time.sleep(.3)
    raise AssertionError("Missing lobby button " + label)


def check_rules():
    pages = ["开局出牌", "基础牌型", "顺子飞机", "四带炸弹", "胜负计分", "更多玩法"]
    close = "关闭玩法说明"

    def on_lobby():
        labels = [n.get("content-desc") for n in lobby_controls()]
        assert {"玩法说明", "设置", "经典斗地主", "好友房"} <= set(labels)
        assert close not in labels

    on_lobby()
    lobby_tap("玩法说明")
    seen = set()
    for index, title in enumerate(pages):
        if index:
            lobby_tap(title)
        items = lobby_controls()
        buttons = [n for n in items if n.get("clickable") == "true"]
        labels = [n.get("content-desc") for n in buttons]
        assert all(labels.count(label) == 1 for label in [*pages, close]), labels
        assert not {"设置", "经典斗地主", "牌型练习"}.intersection(labels), "Lobby still accessible"
        selected = [n.get("content-desc") for n in buttons if n.get("content-desc") in pages
                    and n.get("selected") == "true"]
        assert selected == [title], selected
        content = tuple(n.get("text") or n.get("content-desc") for n in items
                        if n.get("clickable") != "true")
        assert content and content not in seen, f"Page did not change for {title}"
        seen.add(content)
        screen("00-rules" if not index else f"00-rules-{index + 1}")
    lobby_tap(close)
    on_lobby()
    lobby_tap("玩法说明")
    foreground()
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(.6)
    on_lobby()
    lobby_tap("玩法说明")
    # Tap the dimmed margin at the left of the page, near the game tile.
    x, y = screen("00-rules-reopened")
    tap_pixels(x // 30, y // 2)
    on_lobby()
    assert "Lobby mode " not in logs(), "Tap leaked through the rules overlay"
    print("Six rules pages, close, Back, scrim and lobby focus passed.", flush=True)


def save_events(label):
    events = [line for line in logs().splitlines() if any(t in line for t in (
        "Rongxia", "FATAL EXCEPTION", "Fatal signal", "E/Cocos", "AndroidRuntime"))]
    (out / (label + ".log")).write_text("\n".join(events), encoding="utf-8")


def check_settings():
    """Use the same sheet on the lobby and on a drill. Start with default preferences."""
    def state(value=None):
        nodes = lobby_controls()
        labels = [n.get("content-desc") or "" for n in nodes]
        if value is None:
            assert labels.count("设置") == 1 and not any(
                label.startswith(("音效，", "配音，", "动效，")) for label in labels), labels
        else:
            assert {"完成", "游戏设置", "配音，" + value, "音效，" + value, "动效，" + value} <= set(labels), labels
            assert "设置" not in labels and "玩法说明" not in labels, "Background buttons still accessible"
            switches = [n for n in nodes if n.get("class") == "android.widget.Switch"]
            assert len(switches) == 3 and all(n.get("checkable") == "true" and
                n.get("checked") == ("true" if value == "开" else "false") for n in switches)
    state()
    lobby_tap("设置")
    state("开")
    screen("00-settings")
    for option in ["配音", "音效", "动效"]:
        lobby_tap(option + "，开")
    state("关")
    screen("00-settings-off")
    lobby_tap("完成")
    state()
    restart_app("settings-before-restart")
    lobby_tap("残局挑战")
    wait_for("exercise 4 hand 6")
    time.sleep(.6)
    assert "SFX play " not in logs(), "Audio played with settings off"
    state()
    screen("00-endgame")
    lobby_tap("设置")
    state("关")
    screen("00-table-settings")
    for option in ["配音", "音效", "动效"]:
        lobby_tap(option + "，关")
    state("开")
    foreground()
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(.7)
    state()
    assert "lobby resumed" not in logs(), "Back left the table with settings open"
    foreground()
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    wait_for("lobby resumed")
    lobby_tap("设置")
    state("开")
    lobby_tap("完成")
    print("Settings persisted across cold start and worked on both game and lobby.", flush=True)
    restart_app("settings-after-restart")
    wait_for("SFX loaded 74")


def restart_app(label):
    global pid
    foreground()
    before = pid
    save_events(label)
    foreground()
    adb("shell", "am", "start", "-S", "-W", "-n", package + "/" + activity)
    pid = adb("shell", "pidof", package)
    assert pid.isdigit() and pid != before, "Cold restart did not replace the app process"
    wait_for("Kotlin activity ready", 30)
    wait_for("Native lobby ready", 60)
    time.sleep(1)
    foreground()


def play_live(interrupt_service=None, *, classic=False):
    """Play either mode with hints, bid and return after settlement."""
    mode = "classic" if classic else "live"
    pattern = re.compile(r"\[Rongxia\] " + mode + r" (bid|play|settled) v(\d+) (mine|wait) hint (\d+) hand (\d+) x(\d+)")
    acted = set()
    first_play = None
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        foreground()
        log = logs()
        if "FATAL EXCEPTION" in log or "Fatal signal" in log:
            raise AssertionError("App crashed on the live table")
        current = log.rsplit("Native lobby ready", 1)[-1]
        moves = pattern.findall(current)
        if not moves:
            time.sleep(.3)
            continue
        phase, version, turn, hint, count, multiplier = moves[-1]
        if phase == "settled":
            time.sleep(1.4)
            screen("classic-settlement" if classic else "11-settlement")
            assert first_play and int(version) > first_play, "No hand played on the phone"
            assert "Kotlin confirmPlay" in current[current.index("[Rongxia] " + mode + " "):]
            assert interrupt_service is None, "Did not verify the service restart"
            versions = [int(move[1]) for move in moves]
            assert versions == sorted(set(versions)), "Replayed an old snapshot"
            print(f"{mode} settled at v{version}, multiplier {multiplier}, {len(acted)} phone actions.",
                  flush=True)
            if classic:
                table_tap(952, 51)
            else:
                table_tap(640, 444)
            return
        if turn == "wait" or version in acted:
            time.sleep(.25)
            continue
        if phase == "play" and interrupt_service is not None:
            interrupt_service()
            interrupt_service = None
            continue
        acted.add(version)
        if phase == "bid":
            table_tap(961, 444)  # Bid three.
        elif int(hint):
            table_tap(747, 444)
            if not first_play:
                first_play = int(version)
                screen("classic-hint" if classic else "10-hint")
            table_tap(961, 444)
        else:
            table_tap(319, 444)
    raise AssertionError("The live game did not settle in time")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cards-only", action="store_true")
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--classic", action="store_true")
    parser.add_argument("--rules", action="store_true", help="Exercise rules categories and close gestures")
    parser.add_argument("--settings", action="store_true", help="Exercise preferences on an all-on test device")
    parser.add_argument("--recovery", action="store_true")
    parser.add_argument("--existing-server", action="store_true")
    args = parser.parse_args()
    if args.existing_server and (args.recovery or args.cards_only):
        parser.error("--existing-server is incompatible with --recovery and --cards-only")
    if args.recovery and args.cards_only:
        parser.error("--recovery needs a database and the online test")
    target = device()
    print("Using", name, target, flush=True)
    subprocess.run([mumu / "adb.exe", "connect", target[2]], check=True, timeout=15)
    arch = adb("shell", "getprop", "ro.product.cpu.abi")
    if arch not in ("x86_64", "arm64-v8a"):
        raise RuntimeError("Unsupported device architecture")
    if args.release:
        version = json.loads(Path("client/version.json").read_text(encoding="utf-8"))["name"]
        apk = checked_file(Path(f"out/release/v{version}/rongxia-{version}-{arch}.apk"))
    else:
        apk = checked_file(Path(f"out/rongxia-{arch}/rongxia-{arch}-debug.apk"))
    if not args.cards_only and not args.existing_server and (
            not os.environ.get("DATABASE_URL") or not Path("backend/dist/main.js").is_file()):
        raise RuntimeError("Build backend/dist and set DATABASE_URL for an isolated PostgreSQL test database.")
    # Never uninstall an existing copy or clear its storage to resolve a signature mismatch.
    before_launch()
    location = adb("shell", "pm", "path", package, check=False).removeprefix("package:")
    current = None
    if location.startswith("/data/app/") and "/" + package + "-" in location and location.endswith("/base.apk"):
        current = adb("shell", "sha256sum", location).split()[0]
    if current != hashlib.sha256(apk.read_bytes()).hexdigest():
        installed = adb("install", "-r", apk)
        print(installed)
        if "Success" not in installed:
            raise RuntimeError("Install failed, leaving the existing package untouched.")
    before_launch()
    result = adb("shell", "am", "start", "-S", "-W", "-n", package + "/" + activity)
    print(result, flush=True)
    (out / "launch.txt").write_text(result, encoding="utf-8")
    pid = adb("shell", "pidof", package)
    if not pid.isdigit():
        raise RuntimeError("Application process not found")
    try:
        wait_for("Kotlin activity ready", 30)
        wait_for("Native lobby ready", 60)
        wait_for("SFX loaded 74")
        screen("00-lobby")
        assert "SFX play vo_" not in logs(), "Unexpected speech while in the lobby"
        if args.rules:
            check_rules()
        if args.settings:
            check_settings()
        lobby_tap("牌型练习")
        wait_for("SFX play vo_cpu_straight")
        time.sleep(1)
        width, height = screen("01-table")
        assert width > height
        scale = min(width / 1280, height / 720)
        # The settings button sits immediately below the last two cards.
        foreground()
        adb("shell", "input", "swipe", *point(1168, 660), *point(1064, 660), 350)
        wait_for("[Rongxia] selected 2")
        tap(410, 444)
        tap(112, 590)
        wait_for("[Rongxia] selected 1")
        tap(410, 444)
        foreground()
        adb("shell", "input", "swipe", *point(750, 590), *point(960, 590), 550)
        wait_for("[Rongxia] selected 5")
        time.sleep(.6)
        screen("02-swipe")
        tap(410, 444)
        # Index 12 (8) through 15 (5) needs the next 4. Index 17 adds
        # one 4 too many. Both gestures must leave the play uncommitted.
        for end, count, label in [(906, 4, "extend"), (1017, 6, "trim")]:
            foreground()
            adb("shell", "input", "swipe", *point(750, 590), *point(end, 590), 430)
            wait_for(f"[Rongxia] smart swipe {count} -> 5")
            time.sleep(.35)
            screen("02-swipe-" + label)
            assert "[Rongxia] passed 1" not in logs(), "A swipe played the cards without approval"
            tap(410, 444)
        tap(630, 444)
        wait_for("[Rongxia] hint 5")
        tap(863, 444)
        wait_for("[Rongxia] passed 1")
        wait_for("SFX play vo_straight")
        wait_for("Kotlin confirmPlay")
        screen("03-play")
        for number, count in [(2, 2), (3, 4)]:
            tap(863, 444)
            wait_for(f"[Rongxia] exercise {number} hand 20")
            tap(630, 444)
            wait_for(f"[Rongxia] hint {count}")
            tap(863, 444)
            wait_for(f"[Rongxia] passed {number}")
            wait_for("SFX play vo_pair_2" if number == 2 else "SFX play vo_bomb")
        time.sleep(.6)
        screen("04-bomb")
        tap(863, 444)
        wait_for("[Rongxia] exercise 4 hand 6")
        for combo, left in [("bomb", 2), ("single", 1), ("single", 0)]:
            tap(630, 444)
            tap(863, 444)
            wait_for(f"[Rongxia] passed 4 {combo} remaining {left}")
            if left:
                wait_for(f"SFX play vo_left_{left}")
                time.sleep(1.4)
            screen("04-remaining-" + str(left))
        tap(863, 444)
        wait_for("[Rongxia] exercise 5 hand 20")
        tap(630, 444)
        tap(863, 444)
        wait_for("[Rongxia] passed 5 rocket remaining 18")
        time.sleep(.85)
        screen("04-rocket")
        calls = re.findall(r"SFX play (vo_\w+)", logs())
        assert calls == [
            "vo_cpu_straight", "vo_straight", "vo_cpu_pair_a", "vo_pair_2",
            "vo_cpu_pair_2", "vo_bomb", "vo_cpu_pair_2", "vo_bomb", "vo_left_2",
            "vo_single_a", "vo_left_1", "vo_single_2", "vo_rocket",
        ], calls
        tap(398, 51)  # Free play -> first exercise.
        print("Five exercises, rank calls and exactly two low-card voice alerts passed.")
        if args.classic or not args.cards_only:
            table_tap(124, 51)
        if args.classic:
            lobby_tap("经典斗地主")
            screen("classic-deal")
            play_live(classic=True)
        if not args.cards_only:
            check_room(adb, table_tap, tap_pixels, screen, wait_for, foreground, play_live,
                       lobby_tap, restart_app if args.recovery or args.existing_server else None,
                       existing_server=args.existing_server)
            print("Native room and Android, NestJS and PostgreSQL integration passed.")
        if args.classic or not args.cards_only:
            lobby_tap("牌型练习")
            time.sleep(1)
        (out / "memory.txt").write_text(adb("shell", "dumpsys", "meminfo", package), encoding="utf-8")
    finally:
        save_events("app")
        if not any(term in logs() for term in ("FATAL EXCEPTION", "Fatal signal")):
            screen("final")
