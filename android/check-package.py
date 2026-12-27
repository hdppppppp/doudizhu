"""Check Kotlin and Cocos entry points on CI without starting any Android device."""
import json
import os
from pathlib import Path
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as apk:
    assert apk.testzip() is None, "corrupt APK"
    classes = [entry for entry in apk.namelist() if entry.endswith(".dex")]
    for name in ["RongxiaActivity", "RoomActivity", "RoomApi", "LiveBridge", "SessionStore",
                 "TableSounds", "AudioBankKt"]:
        marker = ("com/cocos/game/" + name + ";").encode()
        assert any(marker in apk.read(path) for path in classes), name
    settings = json.loads(apk.read("assets/src/settings.json"))
    assert settings["launch"]["launchScene"] == "db://assets/Table.scene"
    assert settings["splashScreen"] == {"totalTime": 0}, "Unexpected engine splash screen"
    if os.environ.get("ANDROID_VARIANT") == "release":
        assert not settings["engine"].get("debug", False), "Cocos debug export"
    scripts = [p for p in apk.namelist() if p.startswith("assets/") and p.endswith(".js")]
    assert any(b"openRoom" in apk.read(p) and b"confirmPlay" in apk.read(p) for p in scripts)
    assert any(b"LiveBridge" in apk.read(p) for p in scripts)
    effects = sorted(Path("client/android/sfx").glob("rx_*.wav"))
    voices = sorted(Path("client/android/voice").glob("vo_*.wav"))
    lines = json.loads(Path("client/android/voice/lines.json").read_text(encoding="utf8"))
    assert sorted(lines) == [sample.stem for sample in voices]
    assert len(effects) == 17 and len(voices) == 57
    assert any(b"vo_left_2" in apk.read(p) and b"stopVoice" in apk.read(p) for p in scripts)
    for sample in effects + voices:
        assert apk.read("res/raw/" + sample.name) == sample.read_bytes(), sample.name
    print("Verified scene, Kotlin activities, room, Cocos, 17 effects and 57 offline Mandarin calls")
