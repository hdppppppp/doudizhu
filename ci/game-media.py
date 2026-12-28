"""Select shipped Android assets using the supplied CSVs, then verify the packs on CI."""

import argparse
import csv
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import shutil
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED, ZIP_STORED

ROOT = Path(__file__).resolve().parents[1]
MEDIA = ROOT / "client/android/media"
MANDARIN = "mandarin"
VOICE_EXTRAS = {"vo_pass", "vo_bid0", "vo_bid1", "vo_bid2", "vo_bid3"}
SFX = {
    "pick": "S002", "drop": "S157", "uiClick": "S012", "uiBack": "S013",
    "deal": "S058", "endgameDeal": "S082", "single": "S004", "pair": "S004", "triple": "S004", "attached": "S004",
    "quad": "S004", "run": "S005", "chain": "S006", "plane": "S007",
    "blast": "S008", "rocketBlast": "S010", "invalid": "S127",
}
# No entries for background music, greetings, chat lines or unused game modes.
COMBOS = {
    "triplesingle": "sandaiyi", "triplepair": "sandaiyidui", "straight": "shunzi", "pairs": "liandui",
    "plane": "feiji", "planesingles": "feiji", "planepairs": "feiji",
    "foursingles": "sidaier", "fourpairs": "sidailiangdui", "bomb": "zhadan", "rocket": "wangzha",
    "left_1": "baojing1", "left_2": "baojing2", "pass": "buyao1", "bid0": "scorenoorder",
    "bid1": "scoreorder1", "bid2": "scoreorder2", "bid3": "scoreorder3",
}
RANKS = {**{str(n): str(n) for n in range(2, 11)}, "j": "11", "q": "12", "k": "13", "a": "1"}
CPU = {"vo_cpu_straight": "shunzi", "vo_cpu_pair_a": "dui1", "vo_cpu_pair_2": "dui2"}
VOICE_CALLS = {
    **{f"vo_{group}_{rank}": prefix + number for group, prefix in
       (("single", ""), ("pair", "dui"), ("triple", "tuple")) for rank, number in RANKS.items()},
    **{"vo_single_small": "14", "vo_single_big": "15"},
    **{"vo_" + name: key for name, key in COMBOS.items()},
    **CPU,
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def rows(path):
    with path.open(encoding="utf-8-sig", newline="") as stream:
        yield from csv.DictReader(stream)


def unique(items, key):
    result = {}
    for item in items:
        name = key(item)
        require(name not in result, f"Duplicate index key {name}")
        result[name] = item
    return result


def source(folder, row, relative, size):
    path = (folder / row[relative]).resolve()
    require(path.is_relative_to(folder.resolve()), "Path outside supplied material directory")
    data = path.read_bytes()
    require(len(data) == int(row[size]) and sha256(data).hexdigest() == row["SHA-256"].lower(),
            f"Wrong source size or digest for {row['编号']}: {path}")
    return path, data


def track(path, data):
    ext = path.suffix.lower()
    if ext == ".ogg":
        require(data.startswith(b"OggS"), f"Invalid Ogg: {path}")
    else:
        require(ext == ".mp3" and (data.startswith(b"ID3") or
                (data[0] == 255 and data[1] & 224 == 224)), f"Invalid MP3: {path}")
    require(100 < len(data) < 180_000, f"Unexpected recording size: {path}")
    return ext


def archive(path, entries):
    path.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(path, "w") as bundle:
        for name, data in sorted(entries.items()):
            info = ZipInfo(name)
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o100644 << 16
            bundle.writestr(info, data, compresslevel=9)


def make_pack(output, pack_id, title, folder, get, rel, size, seconds):
    files, clips, aliases = {}, {}, {}
    for cue, key in sorted(VOICE_CALLS.items()):
        row = get(cue, key)
        if row["SHA-256"] in aliases:
            clips[cue] = aliases[row["SHA-256"]]
            continue
        src, data = source(folder, row, rel, size)
        ext = track(src, data)
        ms = round(float(row[seconds]) * 1000)
        require(100 <= ms <= 5300, f"Unexpected duration in {pack_id}: {cue} = {ms} ms")
        canonical = "vo_plane" if cue in ("vo_planepairs", "vo_planesingles") else cue
        filename = canonical + ext
        require(filename not in files, f"Duplicate voice file {pack_id}/{filename}")
        files[filename] = data
        clips[cue] = aliases[row["SHA-256"]] = [filename, ms, row["SHA-256"].lower(), row["编号"]]
    archive(output / (pack_id + ".zip"), files)
    return {"id": pack_id, "label": title, "clips": clips}


def collect(root, output):
    audio = root / "音频"
    mandarin = list(rows(audio / "音频对照表.csv"))
    index = unique(mandarin, lambda row: row["编号"])
    mandarin = unique((r for r in mandarin if r["包内相对路径"] and r["编号"].startswith("V")
                       and r["文件名或资源名"].lower().startswith(("man_", "woman_"))
                       and r["使用场景"] != "快捷聊天"),
                      lambda row: row["文件名或资源名"].casefold())

    def standard(cue, key):
        prefix = "man_" if cue in CPU else "woman_"
        return mandarin[prefix + key + ".mp3"]

    packs = [make_pack(output, MANDARIN, "普通话", audio, standard,
                       "包内相对路径", "字节数", "时长（秒）")]
    dialects = audio / "10 方言对局语音"
    indexed = {}
    for row in rows(dialects / "方言语音对照表.csv"):
        code = row["代号"].casefold()
        record = indexed.setdefault(code, {"label": row["语音包"], "voices": {}})
        require(record["label"] == row["语音包"] and re.fullmatch(r"[a-z0-9]+", code), "Invalid dialect")
        records = record["voices"].setdefault(row["声别"], {})
        key = row["对照键"].casefold()
        require(key not in records, f"Duplicate dialect cue {code}/{row['声别']}/{key}")
        records[key] = row
    require(0 < len(indexed) <= 19, "Voice picker supports up to 19 dialects")
    for code, record in indexed.items():
        voices = record["voices"]
        primary = voices.get("女声") or voices.get("未分声别") or voices["男声"]
        opponent = voices.get("男声", primary)

        def dialect(cue, key):
            table = opponent if cue in CPU else primary
            return table[key]

        packs.append(make_pack(output, code, record["label"], dialects, dialect,
                               "相对路径", "字节数", "秒数"))
    effects, effect_index = {}, {}
    for key, code in SFX.items():
        row = index[code]
        require(row["类别"] == "音效" and row["收录状态"] == "已附音频", "Wrong sound effect row")
        src, data = source(audio, row, "包内相对路径", "字节数")
        require(track(src, data) == ".mp3", "Expected SoundPool MP3")
        effects[key + ".mp3"] = data
        effect_index[key] = {"row": code, "sha256": row["SHA-256"].lower()}
    archive(output / "sfx.zip", effects)
    (output / "index.json").write_text(
        json.dumps({"version": 1, "packs": packs, "effects": effect_index},
                   ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Selected {len(VOICE_CALLS)} cues per language across {len(packs)} languages and {len(effects)} effects")


def verified(path, expected):
    with ZipFile(path) as bundle:
        infos = bundle.infolist()
        require(len(infos) == len(expected) and set(bundle.namelist()) == set(expected),
                f"Unexpected entries in {path}")
        for info in infos:
            require(info.file_size <= 180_000, f"Large audio file: {info.filename}")
            data = bundle.read(info)
            require(sha256(data).hexdigest() == expected[info.filename],
                    f"Wrong asset digest: {path}/{info.filename}")
            track(Path(info.filename), data)
            yield info.filename, data


def packed_audio(media):
    index = json.loads((media / "index.json").read_text("utf-8"))
    packs = unique(index["packs"], lambda pack: pack["id"])
    require(index["version"] == 1 and 1 <= len(packs) <= 20 and next(iter(packs)) == MANDARIN,
            "Unexpected voice pack index")
    originals = json.loads((ROOT / "client/android/voice/lines.json").read_text("utf-8"))
    require(set(VOICE_CALLS) == set(originals) | VOICE_EXTRAS, "Incomplete game cue mapping")
    for pack_id, pack in packs.items():
        require(re.fullmatch("[a-z0-9]+", pack_id) and 0 < len(pack["label"]) <= 8, "Invalid pack label or ID")
        require(set(pack["clips"]) == set(VOICE_CALLS), f"Incomplete pack {pack_id}")
        expected = {}
        for name, ms, digest, row in pack["clips"].values():
            require(re.fullmatch(r"vo_[a-z0-9_]+\.(mp3|ogg)", name) and 100 <= ms <= 5300 and
                    re.fullmatch(r"[DV]\d+", row) and re.fullmatch("[a-f0-9]{64}", digest),
                    f"Invalid clip in pack {pack_id}")
            require(expected.setdefault(name, digest) == digest, "Conflicting digest")
        for filename, data in verified(media / (pack_id + ".zip"), expected):
            yield f"voice/{pack_id}/{filename}", data
    require(set(index["effects"]) == set(SFX), "Wrong sound effect list")
    effects = {key + ".mp3": row["sha256"] for key, row in index["effects"].items()}
    for filename, data in verified(media / "sfx.zip", effects):
        yield "sfx/" + filename, data
    # Keep the paths and durations in the APK. Source paths and checksums stay at build time.
    runtime = {"packs": [{
        "id": pack["id"], "label": pack["label"], "clips": {key: clip[:2] for key, clip in pack["clips"].items()},
    } for pack in packs.values()]}
    yield "voice/index.json", json.dumps(runtime, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def check_jokers(deck):
    # Match the 64x64 frames in TableArt. Silhouettes must be legible even
    # without color: neither 大 nor 小 may be a cropped J from a JOKER strip.
    def ink(x, y, red):
        pixels = set()
        for row in range(64):
            offset = ((y + row) * 1024 + x) * 4
            for col in range(64):
                i = offset + col * 4
                if deck[i + 3] > 127:
                    pixels.add((row, col))
                    require((deck[i] > deck[i + 1] + 70) == red, "Wrong card mark color")
        require(pixels, "Missing card mark")
        return pixels

    small, big = ink(256, 128, False), ink(320, 128, True)
    for a, b in [(small, big), (small, ink(640, 0, False)), (big, ink(640, 64, True))]:
        require(len(a & b) < len(a | b) * .45, "Joker rank too similar to another rank")
    require(ink(384, 128, False) == ink(448, 128, True), "Mismatched 王 glyphs")


def packed_art(media):
    sizes = {"deck.rgba": 1024 * 512 * 4, "lobby_sky.webp": 800_000, "Terrace.jpg": 1_000_000,
             "Flare.png": 1_000_000, "Burst.png": 2_500_000}
    expected = json.loads((media / "art.json").read_text("utf-8"))["entries"]
    require(set(expected) == set(sizes), "Unexpected texture list")
    with ZipFile(media / "art.zip") as bundle:
        require(len(bundle.infolist()) == len(sizes) and set(bundle.namelist()) == set(sizes),
                "Unexpected art archive")
        for info in bundle.infolist():
            require(info.file_size <= sizes[info.filename], f"Unexpected texture size: {info.filename}")
            data = bundle.read(info)
            require(sha256(data).hexdigest() == expected[info.filename], f"Wrong texture digest: {info.filename}")
            if info.filename == "deck.rgba":
                require(len(data) == sizes["deck.rgba"], "Unexpected deck dimensions")
                check_jokers(data)
            yield info.filename, data


def install(output, media):
    # Match the generated template's asset and drawable source roots.
    build = output / "build/android/data"
    native = output / "native/engine/android/app/res/drawable-nodpi"
    require((build / "src/settings.json").is_file() and native.is_dir(), "Missing Android export")
    configure(output)
    target = build / "rongxia"
    count = 0
    for name, data in packed_audio(media):
        path = target / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        count += 1
    for name, data in packed_art(media):
        if name == "lobby_sky.webp":
            path = native / name
        elif name == "deck.rgba":
            path = target / name
        else:
            uuid = json.loads((ROOT / "client/assets" / (name + ".meta")).read_text("utf-8"))["uuid"]
            path = build / "assets/main/native" / uuid[:2] / (uuid + Path(name).suffix)
            require(path.is_file(), f"Missing Cocos texture for {name}")
        path.write_bytes(data)
    print(f"Installed and verified {count} game audio entries and five textures")


def configure(output):
    # Apply packaging-only flags after the native library and Gradle dependency
    # cache keys are known. Neither the codec assets nor these flags affect C++.
    gradle = output / "native/engine/android/app/build.gradle"
    before = gradle.read_text(encoding="utf-8")
    anchor = "\nandroid {\n"
    require(before.count(anchor) == 1 and "noCompress" not in before, "Unexpected Cocos packaging configuration")
    after = before.replace(anchor, anchor + "    androidResources {\n        noCompress += ['mp3', 'ogg']\n    }\n\n", 1)
    gradle.write_text(after, encoding="utf-8", newline="\n")


def check_apk(path, media):
    with ZipFile(path) as apk:
        actual = {p for p in apk.namelist() if p.startswith(("assets/rongxia/voice/", "assets/rongxia/sfx/"))}
        for name, data in packed_audio(media):
            entry = "assets/rongxia/" + name
            require(apk.read(entry) == data, f"Asset mismatch in APK: {entry}")
            if name.endswith((".mp3", ".ogg")):
                require(apk.getinfo(entry).compress_type == ZIP_STORED, f"Cannot open on Android: {entry}")
            actual.remove(entry)
        require(not actual, "Unexpected extra audio entries")
        digests = {sha256(apk.read(p)).hexdigest() for p in apk.namelist()
                   if p.endswith((".webp", ".jpg", ".png", ".rgba"))}
        for name, data in packed_art(media):
            if name == "deck.rgba":
                require(apk.read("assets/rongxia/deck.rgba") == data, "Wrong active card atlas")
            require(sha256(data).hexdigest() in digests, f"Missing prebuilt texture: {name}")
    print("Verified packaged language selection, recordings, button sounds and textures")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--media", type=Path, default=MEDIA)
    commands = parser.add_subparsers(dest="action", required=True)
    commands.add_parser("collect").add_argument("source", type=Path)
    commands.add_parser("install").add_argument("output", type=Path)
    commands.add_parser("check-apk").add_argument("apk", type=Path)
    opts = parser.parse_args()
    if opts.action == "collect":
        collect(opts.source, opts.media)
    elif opts.action == "install":
        install(opts.output, opts.media)
    else:
        check_apk(opts.apk, opts.media)


if __name__ == "__main__":
    main()
