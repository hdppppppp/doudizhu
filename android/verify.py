"""Run against the one existing, running instance named exactly MuMu安卓设备.

Run from the repository root on Windows with the CI artifacts under out/.
This script never creates, clones, starts, or reconfigures an emulator.
"""
import hashlib
import json
import os
from pathlib import Path
import re
import struct
import subprocess
import time
import zipfile

from rooms import check_room

package = "io.github.hdppppppp.doudizhu"
activity = "com.cocos.game.RongxiaActivity"
name = "MuMu安卓设备"
mumu = Path(os.environ.get("MUMU_HOME", r"C:\Program Files\Netease\MuMu\nx_main"))
out = Path("out/mumu")
out.mkdir(exist_ok=True)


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


def screen(label):
    foreground()
    data = adb("exec-out", "screencap", "-p", binary=True)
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


if __name__ == "__main__":
    target = device()
    print("Using", name, target, flush=True)
    subprocess.run([mumu / "adb.exe", "connect", target[2]], check=True, timeout=15)
    arch = adb("shell", "getprop", "ro.product.cpu.abi")
    if arch not in ("x86_64", "arm64-v8a"):
        raise RuntimeError("Unsupported device architecture")
    apk = checked_file(Path(f"out/rongxia-{arch}/rongxia-{arch}-debug.apk"))
    server = checked_file(Path("out/rongxia-go-server/rongxia-windows-amd64.zip"))
    with zipfile.ZipFile(server) as archive:
        executable = out / "rongxia.exe"
        executable.write_bytes(archive.read("rongxia.exe"))
    # Never uninstall an existing copy or clear its storage to resolve a signature mismatch.
    print(adb("install", "-r", apk))
    result = adb("shell", "am", "start", "-W", "-n", package + "/" + activity)
    print(result, flush=True)
    (out / "launch.txt").write_text(result, encoding="utf-8")
    pid = adb("shell", "pidof", package)
    if not pid.isdigit():
        raise RuntimeError("Application process not found")
    try:
        wait_for("Kotlin activity ready", 30)
        wait_for("[Rongxia] ready 20", 60)
        time.sleep(1)
        width, height = screen("01-table")
        assert width > height
        scale = min(width / 1280, height / 720)
        tap(112, 590)
        wait_for("[Rongxia] selected 1")
        tap(410, 444)
        foreground()
        adb("shell", "input", "swipe", *point(750, 590), *point(960, 590), 550)
        wait_for("[Rongxia] selected 5")
        time.sleep(.6)
        screen("02-swipe")
        tap(410, 444)
        tap(630, 444)
        wait_for("[Rongxia] hint 5")
        tap(863, 444)
        wait_for("[Rongxia] passed 1")
        wait_for("Kotlin confirmPlay")
        screen("03-play")
        for number, count in [(2, 2), (3, 4)]:
            tap(863, 444)
            tap(630, 444)
            wait_for(f"[Rongxia] hint {count}")
            tap(863, 444)
            wait_for(f"[Rongxia] passed {number}")
        screen("04-bomb")
        tap(863, 444)
        singles = logs().count("[Rongxia] selected 1")
        check_room(adb, tap, tap_pixels, screen, wait_for, foreground, executable)
        assert logs().count("[Rongxia] selected 1") > singles, "Did not resume the Cocos table"
        tap(410, 444)
        (out / "memory.txt").write_text(adb("shell", "dumpsys", "meminfo", package), encoding="utf-8")
        print("Passed exercises, native room and Android-to-Go integration.")
    finally:
        events = [line for line in logs().splitlines() if any(t in line for t in (
            "Rongxia", "FATAL EXCEPTION", "Fatal signal", "E/Cocos", "AndroidRuntime"))]
        (out / "app.log").write_text("\n".join(events), encoding="utf-8")
        screen("final")
