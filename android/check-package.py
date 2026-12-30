"""Check Kotlin and Cocos entry points on CI without starting any Android device."""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import zipfile


def audio_paths(apk):
    # AAPT2 shortens release paths (e.g. res/qo.wav). Check each named raw
    # resource against its own bytes, so swapped recordings fail as well.
    tool = os.environ.get("AAPT2", "aapt2")
    resources = subprocess.check_output([tool, "dump", "resources", apk.filename],
                                        encoding="utf-8", errors="replace")
    return dict(re.findall(r"(?m)^\s*resource 0x[\da-fA-F]+ raw/(\w+)\s+"
                           r"\(\) \(file\) (res/\S+)", resources))


with zipfile.ZipFile(sys.argv[1]) as apk:
    assert apk.testzip() is None, "corrupt APK"
    classes = [entry for entry in apk.namelist() if entry.endswith(".dex")]
    release = os.environ.get("ANDROID_VARIANT") == "release"
    required = ["RongxiaActivity", "RoomActivity", "LiveBridge", "RecorderBridge"]
    ordinary = ["LobbyView", "RoomApi", "SessionStore", "TableSounds", "AudioBankKt", "AccountForm",
                "RoomBoard", "ShopView", "GameSettings", "RulesView", "VoicePacks", "VoicePicker", "UiSounds",
                "UiMotion", "LaunchView", "PageLoading", "HistoryView", "ReplayControls", "HistoryCache", "OfflineReplays"]
    for name in required + ([] if release else ordinary):
        marker = ("com/cocos/game/" + name + ";").encode()
        assert any(marker in apk.read(path) for path in classes), name
    if release:
        for name in ordinary:
            marker = ("com/cocos/game/" + name + ";").encode()
            assert all(marker not in apk.read(path) for path in classes), "Unoptimized class: " + name
    settings = json.loads(apk.read("assets/src/settings.json"))
    assert settings["launch"]["launchScene"] == "db://assets/Table.scene"
    assert settings["splashScreen"] == {"totalTime": 0}, "Unexpected engine splash screen"
    if os.environ.get("ANDROID_VARIANT") == "release":
        assert not settings["engine"].get("debug", False), "Cocos debug export"
    scripts = [p for p in apk.namelist() if p.startswith("assets/") and p.endswith(".js")]
    assert any(b"openRoom" in apk.read(p) and b"confirmPlay" in apk.read(p) for p in scripts)
    assert any(b"LiveBridge" in apk.read(p) for p in scripts)
    for method in [b"tableReady", b"pollLobby", b"hideLobby", b"showLobby", b"lobbySettings", b"pollBack", b"tableLoading",
                   b"recordOffline", b"replayState"]:
        assert any(method in apk.read(p) for p in scripts), method
        assert any(method in apk.read(p) for p in classes), method
    illustrations = [p for p in apk.namelist() if p.startswith("res/") and p.endswith(".webp")]
    history_art = Path("client/android/res/drawable-nodpi/history_panel.webp").read_bytes()
    assert any(apk.read(p) == history_art for p in illustrations), "Missing history panel"
    for filename in json.loads(Path("ci/shop-art.json").read_text(encoding="utf8"))["entries"]:
        asset = (Path("client/android/res/drawable-nodpi") / filename).read_bytes()
        assert any(apk.read(p) == asset for p in illustrations), f"Missing shop art for {filename}"
    for mode in ("classic", "offline", "friends", "practice", "free", "endgame", "brand"):
        asset = Path(f"client/android/res/drawable-nodpi/lobby_{mode}.webp").read_bytes()
        assert any(apk.read(p) == asset for p in illustrations), f"Missing lobby art for {mode}"
    for graphic in ("pals", "panel", "login", "register", "friends", "action", "seat_bot",
                    "settings", "gear", "switch_on", "switch_off"):
        asset = Path(f"client/android/res/drawable-nodpi/room_{graphic}.webp").read_bytes()
        assert any(apk.read(p) == asset for p in illustrations), f"Missing room art for {graphic}"
    for graphic in ("panel", "close", "tab"):
        asset = Path(f"client/android/res/drawable-nodpi/rules_{graphic}.webp").read_bytes()
        assert any(apk.read(p) == asset for p in illustrations), f"Missing rules art for {graphic}"
    effects = sorted(Path("client/android/sfx").glob("rx_*.wav"))
    voices = sorted(Path("client/android/voice").glob("vo_*.wav"))
    lines = json.loads(Path("client/android/voice/lines.json").read_text(encoding="utf8"))
    assert sorted(lines) == [sample.stem for sample in voices]
    assert len(effects) == 17 and len(voices) == 57
    assert any(b"vo_left_2" in apk.read(p) and b"stopVoice" in apk.read(p) for p in scripts)
    samples = effects + voices
    paths = {s.stem: "res/raw/" + s.name for s in samples}
    if not set(paths.values()).issubset(apk.namelist()):
        paths = audio_paths(apk)
    for sample in samples:
        assert sample.stem in paths, "Missing raw resource " + sample.stem
        assert apk.read(paths[sample.stem]) == sample.read_bytes(), sample.name
    print("Verified scene, Kotlin activities, room, Cocos and fallback PCM audio")
