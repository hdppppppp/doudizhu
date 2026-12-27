"""Run on a fresh x86_64 Android emulator in Actions, never on a user's phone."""
from pathlib import Path
import struct
import subprocess
import time
from rooms import check_room

package = "io.github.hdppppppp.doudizhu"
activity = "com.cocos.game.RongxiaActivity"
out = Path("evidence")
out.mkdir(exist_ok=True)


def adb(*args, binary=False, check=True):
    result = subprocess.run(["adb", *map(str, args)], check=check, stdout=subprocess.PIPE, timeout=75)
    return result.stdout if binary else result.stdout.decode("utf-8", "replace").strip()


def screen(name):
    data = adb("exec-out", "screencap", "-p", binary=True)
    (out / (name + ".png")).write_bytes(data)
    return struct.unpack(">II", data[16:24])


def logs():
    return adb("logcat", "-d", "-v", "brief", check=False)


def wait_for(message, timeout=15):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        log = logs()
        if message in log:
            print(message, flush=True)
            return
        if "FATAL EXCEPTION" in log or "Fatal signal" in log:
            break
        time.sleep(0.5)
    raise AssertionError("Android log missing " + message)


def tap(x, y):
    adb("shell", "input", "tap", x, y)
    time.sleep(.65)


assert adb("shell", "getprop", "ro.kernel.qemu") == "1", "Requires disposable emulator"
adb("shell", "wm", "size", "720x1280")
adb("shell", "wm", "density", "260")
adb("shell", "settings", "put", "secure", "immersive_mode_confirmations", "confirmed")
adb("shell", "input", "keyevent", "KEYCODE_WAKEUP")
adb("shell", "wm", "dismiss-keyguard")
print(adb("install", "-r", "apk/rongxia-x86_64-debug.apk"))
adb("logcat", "-c")
try:
    result = adb("shell", "am", "start", "-W", "-n", package + "/" + activity)
    print(result, flush=True)
    (out / "launch.txt").write_text(result)
    wait_for("Kotlin activity ready", 30)
    wait_for("[Rongxia] ready 20", 90)
    time.sleep(3)
    assert screen("01-table") == (1280, 720)
    tap(112, 590)
    wait_for("[Rongxia] selected 1")
    tap(410, 444)
    adb("shell", "input", "swipe", 750, 590, 960, 590, 550)
    wait_for("[Rongxia] selected 5")
    time.sleep(1)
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
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    time.sleep(2)
    adb("shell", "am", "start", "-W", "-n", package + "/" + activity)
    time.sleep(2)
    tap(863, 444)
    tap(630, 444)
    assert logs().count("[Rongxia] hint 5") >= 2, "Could not resume the same session"
    screen("05-resume")
    (out / "memory.txt").write_text(adb("shell", "dumpsys", "meminfo", package))
    print("Passed all exercises, Kotlin bridge and background/foreground smoke test.")
    singles = logs().count("[Rongxia] selected 1")
    check_room(adb, tap, screen, wait_for)
    assert logs().count("[Rongxia] selected 1") > singles, "Did not return to playable table"
finally:
    log = logs()
    relevant = ("Rongxia", "Cocos", "cocos", "AndroidRuntime", "Fatal signal", "JS: ", "libEGL", "JSB")
    lines = [line for line in log.splitlines() if any(word in line for word in relevant)]
    (out / "app.log").write_text("\n".join(lines))
    print("\n".join(lines[-75:]))
    screen("final")
