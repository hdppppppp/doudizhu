"""Run against the one existing, running instance named exactly MuMu安卓设备.

Run from the repository root on Windows with the CI artifacts under out/.
Use --cards-only to test the default, audible drill without a backend.
Add --classic for an offline game and --release for the locally signed APK.
Add --rules for every illustrated rules page, --settings for the preference sheet.
Add --media for offline voice, controls and effect checks on a media-enabled APK.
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
    # The Windows ADB client can emit CRLF (or CRCRLF) even with -v brief.
    # Drop the carriage returns before matching a voice ID at the end of a line.
    return adb("logcat", "-d", "--pid=" + pid, "-v", "brief", check=False).replace("\r", "")


def wait_for(message, timeout=15, *, regex=False):
    pattern = re.compile(message if regex else re.escape(message), re.M)
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        log = logs()
        if "FATAL EXCEPTION" in log or "Fatal signal" in log:
            break
        match = pattern.search(log)
        if match:
            print(match.group(), flush=True)
            return match
        time.sleep(.4)
    raise AssertionError("Android log missing " + message)


def tap_pixels(x, y):
    foreground()
    adb("shell", "input", "tap", x, y)
    time.sleep(.65)


def point(x, y):
    return round(width / 2 + (x - 640) * scale), round(height / 2 + (y - 360) * scale)


def card_x(index, count, wide_faces):
    # Aim at the exposed index of the 142-unit card face. Wider displays
    # reveal more of each card while keeping the whole hand centered.
    spacing = min(64, max(54, int((width / scale - 242) / 19))) if wide_faces else 53
    return 640 + (index - (count - 1) / 2) * spacing - (43 if wide_faces else 22)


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
    scrolls = 0
    while time.monotonic() < deadline:
        nodes = lobby_controls()
        candidates = [n for n in nodes
                      if (n.get("content-desc") or n.get("text")) == label and n.get("clickable") == "true"
                      and n.get("enabled") == "true"]
        if len(candidates) == 1:
            tap_control(candidates[0])
            return
        areas = [n for n in nodes if n.get("scrollable") == "true" and
                 n.get("content-desc") in ("声音选项", "体验选项")]
        if len(areas) == 1 and scrolls < 4:
            x1, y1, x2, y2 = map(int, re.findall(r"\d+", areas[0].get("bounds")))
            top, bottom = y1 + (y2-y1)//5, y2 - (y2-y1)//5
            start, end = (bottom, top) if scrolls < 2 else (top, bottom)
            foreground()
            adb("shell", "input", "swipe", (x1+x2)//2, start, (x1+x2)//2, end, 300)
            scrolls += 1
        time.sleep(.3)
    raise AssertionError("Missing lobby button " + label)


def tap_control(control):
    x1, y1, x2, y2 = map(int, re.findall(r"\d+", control.get("bounds")))
    if not re.search(r"mCurrentFocus=.*" + re.escape(package + "/" + activity),
                     adb("shell", "dumpsys", "window")):
        raise RuntimeError("Game window no longer has focus.")
    tap_pixels((x1 + x2) // 2, (y1 + y2) // 2)


def check_rules():
    pages = ["开局出牌", "基础牌型", "顺子飞机", "四带炸弹", "胜负计分", "更多玩法"]
    close = "关闭玩法说明"

    def on_lobby():
        labels = [n.get("content-desc") for n in lobby_controls()]
        assert {"玩法说明", "设置", "经典斗地主", "单机斗地主", "好友房"} <= set(labels)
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
        assert not {"设置", "经典斗地主", "单机斗地主", "牌型练习"}.intersection(labels), "Lobby still accessible"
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
        if value is not None:
            lobby_tap("声音设置")
        nodes = lobby_controls()
        labels = [n.get("content-desc") or "" for n in nodes]
        if value is None:
            assert labels.count("设置") == 1 and not any(
                label.startswith(("音效，", "配音，", "动效，", "音乐，")) for label in labels), labels
        else:
            assert {"完成", "游戏设置", "配音，" + value, "音效，" + value,
                    "音乐，" + value} <= set(labels), labels
            assert "设置" not in labels and "玩法说明" not in labels, "Background buttons still accessible"
            switches = [n for n in nodes if n.get("class") == "android.widget.Switch"]
            assert len(switches) == 3 and all(n.get("checkable") == "true" and
                n.get("checked") == ("true" if value == "开" else "false") for n in switches)
            lobby_tap("体验设置")
            nodes = lobby_controls()
            switches = [n for n in nodes if n.get("class") == "android.widget.Switch"]
            assert len(switches) == 1 and switches[0].get("content-desc") == "动效，" + value
            assert switches[0].get("checked") == ("true" if value == "开" else "false")
            lobby_tap("声音设置")
    state()
    lobby_tap("设置")
    state("开")
    screen("00-settings")
    for option in ["配音", "音乐", "音效", "动效"]:
        if option == "动效": lobby_tap("体验设置")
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
    assert "Music playing " not in logs(), "Music played with setting off"
    state()
    screen("00-endgame")
    lobby_tap("设置")
    state("关")
    screen("00-table-settings")
    for option in ["配音", "音乐", "音效", "动效"]:
        if option == "动效": lobby_tap("体验设置")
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
    wait_for_audio()


def wait_for_audio():
    # v1.0.0 loaded one combined PCM bank. New builds load speech separately.
    count = wait_for(r"SFX loaded (\d+)$", regex=True).group(1)
    if count == "74" and not args.media:
        return
    assert count == "23", "Expected 23 table effects, got " + count
    return wait_for(r"Voice loaded ([a-z0-9_]+) (?:62|69)$", 24, regex=True).group(1)


def check_media_settings(original):
    """Select each offline pack, including MP3 and OGG, and check the saved choice."""
    index = json.loads(Path("client/android/media/index.json").read_text(encoding="utf-8"))
    packs = {pack["id"]: pack for pack in index["packs"]}
    labels = {"male": "男声", "female": "女声", "original": "原声"}
    original_pack = packs[original]
    original_label = original_pack["label"]
    original_speaker = labels[original_pack["gender"]]
    lobby_tap("设置")
    wait_for("UI play uiClick")
    screen("00-media-settings")
    lobby_tap(f"配音语言，{original_label}，{original_speaker}")
    screen("00-voice-picker")
    controls = {n.get("content-desc").removesuffix("，已选"): n for n in lobby_controls()
                if n.get("clickable") == "true" and n.get("content-desc")}
    assert controls[original_label].get("selected") == "true"
    # Check both sets of cues. Return to the female OGG pack for the next drill.
    if original_speaker == "原声":
        lobby_tap("普通话")
        controls = {n.get("content-desc").removesuffix("，已选"): n for n in lobby_controls()
                    if n.get("clickable") == "true" and n.get("content-desc")}
        original_speaker = next(name for name in ["男声", "女声"] if controls[name].get("selected") == "true")
    for speaker, suffix in [("男声", "_male"), ("女声", "")]:
        tap_control(controls[speaker])
        for key, pack in packs.items():
            if pack["gender"] != ("male" if suffix else "female"):
                continue
            tap_control(controls[pack["label"]])
            wait_for("Voice loaded " + key + " 69", 24)
            wait_for_preview(key)
        if suffix:
            tap_control(controls["广西靓仔"])
            wait_for("Voice loaded guangxi 69", 24)
            wait_for_preview("guangxi")
            assert not any((n.get("text") or "") in ("男声", "女声") for n in lobby_controls())
            tap_control(controls["马普"])
            assert any(n.get("content-desc") == "男声，已选" for n in lobby_controls())
    if list(packs.values())[-1]["language"] != "mapu":
        key = "mapu"
        tap_control(controls["马普"])
        wait_for_preview(key)
    lobby_tap("返回设置")
    wait_for("UI play uiBack")
    assert any(n.get("content-desc") == "配音语言，马普，女声" for n in lobby_controls())
    lobby_tap("完成")
    restart_app("voice-all-packs")
    assert wait_for_audio() == "mapu"
    print(f"All {len(packs)} language packs loaded and previewed, and the selected one survived restart.",
          flush=True)
    return original, original_label, original_speaker


def wait_for_preview(pack_id):
    # End-of-line matching avoids treating a preview by a different pack as success.
    wait_for("Voice selected " + re.escape(pack_id) + r"$", regex=True)
    wait_for(r"Voice preview vo_pair_2 [\d.]+ " + re.escape(pack_id) + r"$", regex=True)


def check_table_voice(original, original_label, original_speaker):
    """Use actual practice moves in one OGG and one MP3 pack, and exercise independent mute switches."""
    lobby_tap("牌型练习")
    wait_for("exercise 1 hand 20")
    wait_for("deck loaded 42")

    def markers():
        return [line for line in logs().splitlines() if any(marker in line for marker in
                ("SFX play ", "UI play ", "Voice preview "))]

    def play_first(pack, effects_on):
        time.sleep(.6)
        before = len(markers())
        table_tap(630, 416)
        table_tap(863, 416)
        time.sleep(.6)
        events = "\n".join(markers()[before:])
        assert re.search(r"SFX play vo_straight [\d.]+ " + re.escape(pack) + r"$", events, re.M), events
        if effects_on:
            assert "SFX play run " in events and "UI play uiClick" in events, events
        else:
            assert all("SFX play vo_" in line for line in events.splitlines()), events

    # 马普 uses OGG and 四川话 uses MP3.
    play_first("mapu", True)
    screen("01-ogg-play")
    lobby_tap("设置")
    lobby_tap("音效，开")
    assert any(n.get("content-desc") == "音效，关" for n in lobby_controls())
    lobby_tap("配音语言，马普，女声")
    lobby_tap("四川话")
    wait_for("Voice loaded sc 69")
    wait_for_preview("sc")
    lobby_tap("返回设置")
    lobby_tap("完成")
    # Right after a win, re-enter the same puzzle.
    table_tap(410, 416)
    play_first("sc", False)
    screen("01-mp3-play-muted-effects")
    lobby_tap("设置")
    lobby_tap("音效，关")
    lobby_tap("配音，开")
    lobby_tap("配音语言，四川话，女声")
    before = len(markers())
    lobby_tap("普通话")
    wait_for("Voice loaded mandarin 69")
    assert not any("Voice preview" in line for line in markers()[before:]), "Preview played with voice off"
    foreground()
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(.65)
    assert any(n.get("content-desc") == "配音语言，普通话，女声" for n in lobby_controls())
    lobby_tap("完成")
    before = len(markers())
    table_tap(410, 416)
    time.sleep(.55)
    table_tap(630, 416)
    table_tap(863, 416)
    time.sleep(.6)
    events = "\n".join(markers()[before:])
    assert "SFX play run " in events and "SFX play vo_" not in events, events
    lobby_tap("设置")
    if original != "mandarin":
        lobby_tap("配音语言，普通话，女声")
        if original_speaker == "男声":
            lobby_tap("男声")
        if original_label != "普通话":
            lobby_tap(original_label)
        wait_for("Voice selected " + original)
        lobby_tap("返回设置")
    lobby_tap("配音，关")
    lobby_tap("完成")
    restart_app("voice-gameplay")
    assert wait_for_audio() == original
    print("Voice and UI effects switched independently, and both OGG and MP3 game calls played.", flush=True)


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


def play_live(interrupt_service=None, *, classic=False, stay=False):
    """Play either mode with hints, bid and return after settlement."""
    mode = "classic" if classic else "live"
    pattern = re.compile(r"\[Rongxia\] " + mode + r" (bid|double|play|settled) v(\d+) (mine|wait) hint (\d+) hand (\d+) x(\d+)")
    acted = set()
    first_play = None
    deadline = time.monotonic() + 300
    while time.monotonic() < deadline:
        foreground()
        log = logs()
        if "FATAL EXCEPTION" in log or "Fatal signal" in log:
            raise AssertionError("App crashed on the live table")
        current = log.rsplit("Native lobby ready", 1)[-1]
        # A previous game may have been forfeited without restarting the app.
        starts = list(re.finditer(r"\[Rongxia\] " + mode + r" bid v1 (?:mine|wait)", current))
        if starts:
            current = current[starts[-1].start():]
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
            if stay:
                return
            if classic:
                table_tap(112, 44)
            else:
                table_tap(808, 622)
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
            table_tap(800, 416)  # Call or rob.
        elif phase == "double":
            screen("classic-double" if classic else "06-double-controls")
            table_tap(824, 416)  # Super double.
        elif int(hint):
            table_tap(780, 416)
            if not first_play:
                first_play = int(version)
                screen("classic-hint" if classic else "10-hint")
            table_tap(988, 416)
        else:
            table_tap(292, 416)
    raise AssertionError("The live game did not settle in time")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cards-only", action="store_true")
    parser.add_argument("--release", action="store_true")
    parser.add_argument("--classic", action="store_true")
    parser.add_argument("--rules", action="store_true", help="Exercise rules categories and close gestures")
    parser.add_argument("--settings", action="store_true", help="Exercise preferences on an all-on test device")
    parser.add_argument("--media", action="store_true", help="Exercise the indexed textures, effects and voices")
    parser.add_argument("--output", type=Path, default=out, help="Where to save game screenshots and logs")
    parser.add_argument("--recovery", action="store_true")
    parser.add_argument("--existing-server", action="store_true")
    args = parser.parse_args()
    out = args.output
    out.mkdir(parents=True, exist_ok=True)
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
        initial_voice = wait_for_audio()
        screen("00-lobby")
        assert "SFX play vo_" not in logs(), "Unexpected speech while in the lobby"
        if args.rules:
            check_rules()
        if args.settings:
            check_settings()
        if args.media:
            saved_voice = check_media_settings(initial_voice)
            width, height = screen("00-lobby-restart")
            scale = min(width / 1280, height / 720)
            check_table_voice(*saved_voice)
        lobby_tap("牌型练习")
        wait_for("SFX play vo_cpu_straight")
        time.sleep(1)
        width, height = screen("01-table")
        assert width > height
        scale = min(width / 1280, height / 720)
        wide_faces = "deck loaded 42" in logs()
        ranks = [card_x(i, 20, wide_faces) for i in range(20)]
        # The settings button sits immediately below the last two cards.
        foreground()
        adb("shell", "input", "swipe", *point(ranks[19], 660), *point(ranks[18], 660), 350)
        wait_for("[Rongxia] selected 2")
        tap(410, 416)
        tap(ranks[0], 590)
        wait_for("[Rongxia] selected 1")
        tap(410, 416)
        foreground()
        adb("shell", "input", "swipe", *point(ranks[12], 590), *point(ranks[16], 590), 550)
        wait_for("[Rongxia] selected 5")
        time.sleep(.6)
        screen("02-swipe")
        tap(410, 416)
        # Index 12 (8) through 15 (5) needs the next 4. Index 17 adds
        # one 4 too many. Both gestures must leave the play uncommitted.
        for end, count, label in [(15, 4, "extend"), (17, 6, "trim")]:
            foreground()
            adb("shell", "input", "swipe", *point(ranks[12], 590), *point(ranks[end], 590), 430)
            wait_for(f"[Rongxia] smart swipe {count} -> 5")
            time.sleep(.35)
            screen("02-swipe-" + label)
            assert "[Rongxia] passed 1" not in logs(), "A swipe played the cards without approval"
            tap(410, 416)
        tap(630, 416)
        wait_for("[Rongxia] hint 5")
        tap(863, 416)
        wait_for("[Rongxia] passed 1")
        wait_for("SFX play vo_straight")
        wait_for("Kotlin confirmPlay")
        screen("03-play")
        for number, count in [(2, 2), (3, 4)]:
            tap(863, 416)
            wait_for(f"[Rongxia] exercise {number} hand 20")
            tap(630, 416)
            wait_for(f"[Rongxia] hint {count}")
            tap(863, 416)
            wait_for(f"[Rongxia] passed {number}")
            wait_for("SFX play vo_pair_2" if number == 2 else "SFX play vo_bomb")
        time.sleep(.6)
        screen("04-bomb")
        tap(863, 416)
        wait_for("[Rongxia] exercise 4 hand 6")
        for combo, left in [("bomb", 2), ("single", 1), ("single", 0)]:
            tap(630, 416)
            tap(863, 416)
            wait_for(f"[Rongxia] passed 4 {combo} remaining {left}")
            if left:
                wait_for(f"SFX play vo_left_{left}")
                time.sleep(1.4)
            screen("04-remaining-" + str(left))
        tap(863, 416)
        wait_for("[Rongxia] exercise 5 hand 20")
        if args.media:
            time.sleep(.55)
            screen("04-jokers-in-hand")
        tap(630, 416)
        tap(863, 416)
        wait_for("[Rongxia] passed 5 rocket remaining 18")
        time.sleep(.85)
        screen("04-rocket")
        calls = re.findall(r"SFX play (vo_\w+)", logs())
        assert calls == [
            "vo_cpu_straight", "vo_straight", "vo_cpu_pair_a", "vo_pair_2",
            "vo_cpu_pair_2", "vo_bomb", "vo_cpu_pair_2", "vo_bomb", "vo_left_2",
            "vo_single_a", "vo_left_1", "vo_single_2", "vo_rocket",
        ], calls
        if args.media:
            audio = re.findall(r"SFX play (\w+) [\d.]+(?: \w+)?$", logs(), re.M)
            for sequence in [("throw", "run"), ("fuse", "blast"), ("rocket", "rocketBlast")]:
                begin = audio.index(sequence[0])
                assert sequence[1] in audio[begin + 1:], (sequence, audio)
            assert {"deal", "endgameDeal", "single", "pair"} <= set(audio), audio
        tap(398, 51)  # Free play -> first exercise.
        print("Five exercises, rank calls and exactly two low-card voice alerts passed.")
        if args.classic or not args.cards_only:
            table_tap(124, 51)
        if args.classic:
            lobby_tap("单机斗地主")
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
