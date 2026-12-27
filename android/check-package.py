"""Check Kotlin and Cocos entry points on CI without starting any Android device."""
import json
from pathlib import Path
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as apk:
    assert apk.testzip() is None, "corrupt APK"
    classes = [entry for entry in apk.namelist() if entry.endswith(".dex")]
    for name in ["RongxiaActivity", "RoomActivity", "RoomApi", "TableSounds"]:
        marker = ("com/cocos/game/" + name + ";").encode()
        assert any(marker in apk.read(path) for path in classes), name
    settings = json.loads(apk.read("assets/src/settings.json"))
    assert settings["launch"]["launchScene"] == "db://assets/Table.scene"
    scripts = [p for p in apk.namelist() if p.startswith("assets/") and p.endswith(".js")]
    assert any(b"openRoom" in apk.read(p) and b"confirmPlay" in apk.read(p) for p in scripts)
    samples = sorted(Path("client/android/sfx").glob("rx_*.wav"))
    assert len(samples) == 19
    for sample in samples:
        assert apk.read("res/raw/" + sample.name) == sample.read_bytes(), sample.name
    print("Verified launch scene, Kotlin activities, room client, Cocos bridges and 19 PCM sounds")
