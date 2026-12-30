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
    "deal": "S001", "endgameDeal": "S082", "single": "S004", "pair": "S004", "triple": "S004", "attached": "S004",
    "quad": "S004", "run": "S005", "chain": "S006", "plane": "S007",
    "blast": "S008", "rocketBlast": "S010", "invalid": "S127",
    "landlord": "S003", "alert": "S011", "score": "S015", "flip": "S023",
}
# Supplied background music uses a separate manifest and streamed playback.
COMBOS = {
    "triplesingle": "sandaiyi", "triplepair": "sandaiyidui", "straight": "shunzi", "pairs": "liandui",
    "plane": "feiji", "planesingles": "feiji", "planepairs": "feiji",
    "foursingles": "sidaier", "fourpairs": "sidailiangdui", "bomb": "zhadan", "rocket": "wangzha",
    "left_1": "baojing1", "left_2": "baojing2", "pass": "buyao1", "bid0": "scorenoorder",
    "bid1": "scoreorder1", "bid2": "scoreorder2", "bid3": "scoreorder3",
}
RANKS = {**{str(n): str(n) for n in range(2, 11)}, "j": "11", "q": "12", "k": "13", "a": "1"}
CPU = {"vo_cpu_straight": "shunzi", "vo_cpu_pair_a": "dui1", "vo_cpu_pair_2": "dui2"}
DECISIONS = {
    "vo_call": "order", "vo_no_call": "noorder", "vo_rob": "rob1", "vo_no_rob": "norob",
    "vo_double_1": "bujiabei", "vo_double_2": "jiabei", "vo_double_4": "chaojijiabei",
}
VOICE_CALLS = {
    **{f"vo_{group}_{rank}": prefix + number for group, prefix in
       (("single", ""), ("pair", "dui"), ("triple", "tuple")) for rank, number in RANKS.items()},
    **{"vo_single_small": "14", "vo_single_big": "15"},
    **{"vo_" + name: key for name, key in COMBOS.items()},
    **CPU, **DECISIONS,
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


def make_pack(output, decisions, language, title, gender, folder, primary, opponent, rel, seconds):
    pack_id = language + ("_male" if gender == "male" else "")
    files, clips, aliases = {}, {}, {}
    for cue, key in sorted(VOICE_CALLS.items()):
        row = (opponent if cue in CPU else primary)[key]
        if row["SHA-256"] in aliases:
            clips[cue] = aliases[row["SHA-256"]]
            continue
        src, data = source(folder, row, rel, "字节数")
        ext = track(src, data)
        ms = round(float(row[seconds]) * 1000)
        require(100 <= ms <= 5300, f"Unexpected duration in {pack_id}: {cue} = {ms} ms")
        canonical = "vo_plane" if cue in ("vo_planepairs", "vo_planesingles") else cue
        filename = canonical + ext
        require(filename not in files, f"Duplicate voice file {pack_id}/{filename}")
        # Keep all original language archives byte-identical. Only the new
        # decision lines and additional male recordings need uploading.
        if cue in DECISIONS:
            decisions[f"{pack_id}/{filename}"] = data
        else:
            files[filename] = data
        clips[cue] = aliases[row["SHA-256"]] = [filename, ms, row["SHA-256"].lower(), row["编号"]]
    archive(output / (pack_id + ".zip"), files)
    return {"id": pack_id, "language": language, "gender": gender, "label": title, "clips": clips}


def collect(root, output):
    audio = root / "音频"
    mandarin = list(rows(audio / "音频对照表.csv"))
    index = unique(mandarin, lambda row: row["编号"])
    mandarin = unique((r for r in mandarin if r["包内相对路径"] and r["编号"].startswith("V")
                       and r["文件名或资源名"].lower().startswith(("man_", "woman_"))
                       and r["使用场景"] != "快捷聊天"),
                      lambda row: row["文件名或资源名"].casefold())

    packs, decisions = [], {}

    def add_language(code, label, voices, folder, rel, seconds):
        if set(voices) == {"未分声别"}:
            variants = [("original", voices["未分声别"], voices["未分声别"])]
        else:
            require(set(voices) == {"女声", "男声"}, f"Incomplete voice selection for {code}")
            variants = [("female", voices["女声"], voices["男声"]), ("male", voices["男声"], voices["女声"])]
        for gender, primary, opponent in variants:
            packs.append(make_pack(output, decisions, code, label, gender, folder, primary, opponent, rel, seconds))

    standard = {}
    for label, prefix, special in [("女声", "woman_", "V018"), ("男声", "man_", "V017")]:
        standard[label] = {name[len(prefix):-4]: row for name, row in mandarin.items()
                           if name.startswith(prefix) and name.endswith(".mp3")}
        # The supplied Mandarin super-double recordings use numeric file names.
        row = index[special]
        require(row["中文名称"] == "超级加倍" and label in row["包内相对路径"], "Wrong Mandarin super double")
        standard[label]["chaojijiabei"] = row
    add_language(MANDARIN, "普通话", standard, audio, "包内相对路径", "时长（秒）")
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
        add_language(code, record["label"], record["voices"], dialects, "相对路径", "秒数")
    archive(output / "decisions.zip", decisions)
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
        json.dumps({"version": 2, "packs": packs, "effects": effect_index},
                   ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    print(f"Selected {len(VOICE_CALLS)} cues per voice across {len(indexed)+1} languages, "
          f"{len(packs)} voices and {len(effects)} effects")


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


def source_audio(media):
    index = json.loads((media / "index.json").read_text("utf-8"))
    packs = unique(index["packs"], lambda pack: pack["id"])
    require(index["version"] == 2 and 1 <= len(packs) <= 40 and next(iter(packs)) == MANDARIN,
            "Unexpected voice pack index")
    originals = json.loads((ROOT / "client/android/voice/lines.json").read_text("utf-8"))
    require(set(VOICE_CALLS) == set(originals) | VOICE_EXTRAS | set(DECISIONS), "Incomplete game cue mapping")
    languages, decisions = {}, {}
    for pack_id, pack in packs.items():
        lang, gender = pack["language"], pack["gender"]
        require(re.fullmatch("[a-z0-9]+", lang) and 0 < len(pack["label"]) <= 8 and
                pack_id == lang + ("_male" if gender == "male" else ""), "Invalid pack label or ID")
        languages.setdefault(lang, set()).add(gender)
        require(set(pack["clips"]) == set(VOICE_CALLS), f"Incomplete pack {pack_id}")
        expected = {}
        for cue, (name, ms, digest, row) in pack["clips"].items():
            require(re.fullmatch(r"vo_[a-z0-9_]+\.(mp3|ogg)", name) and 100 <= ms <= 5300 and
                    re.fullmatch(r"[DV]\d+", row) and re.fullmatch("[a-f0-9]{64}", digest),
                    f"Invalid clip in pack {pack_id}")
            if cue in DECISIONS:
                require(Path(name).stem == cue, "Mismatched decision line")
                decisions[f"{pack_id}/{name}"] = digest
            else:
                require(expected.setdefault(name, digest) == digest, "Conflicting digest")
        for filename, data in verified(media / (pack_id + ".zip"), expected):
            yield f"voice/{pack_id}/{filename}", data
    require(len(languages) <= 20 and all(voices in ({"original"}, {"female", "male"})
                                        for voices in languages.values()), "Incomplete language variants")
    for filename, data in verified(media / "decisions.zip", decisions):
        yield "voice/" + filename, data
    require(set(index["effects"]) == set(SFX), "Wrong sound effect list")
    effects = {key + ".mp3": row["sha256"] for key, row in index["effects"].items()}
    for filename, data in verified(media / "sfx.zip", effects):
        yield "sfx/" + filename, data
    yield from packed_music(media)
    # Keep the paths and durations in the APK. Source paths and checksums stay at build time.
    runtime = {"packs": [{
        "id": pack["id"], "language": pack["language"], "gender": pack["gender"], "label": pack["label"],
        "clips": {key: clip[:2] for key, clip in pack["clips"].items()},
    } for pack in packs.values()]}
    yield "voice/index.json", json.dumps(runtime, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def packed_audio(media):
    # Runtime assets are addressed by content, never by the supplied filename.
    # Identical clips across cues and languages share one APK entry. The source
    # manifests and their provenance remain unchanged and are verified above.
    entries = dict(source_audio(media))
    paths = {name: 'media/' + sha256(data).hexdigest()[:24] + Path(name).suffix
             for name, data in entries.items() if name.endswith(('.mp3', '.ogg'))}
    emitted = {}
    for name, data in entries.items():
        if name in paths:
            target = paths[name]
            if target in emitted:
                require(emitted[target] == data, 'Content-address collision')
                continue
            emitted[target] = data
            yield target, data
        elif name == 'voice/index.json':
            index = json.loads(data)
            for pack in index['packs']:
                for clip in pack['clips'].values():
                    clip[0] = 'rongxia/' + paths['voice/' + pack['id'] + '/' + clip[0]]
            yield name, json.dumps(index, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
        elif name == 'music/index.json':
            index = {key: 'rongxia/' + paths['music/' + value] for key, value in json.loads(data).items()}
            yield name, json.dumps(index, separators=(',', ':')).encode('utf-8')
        else:
            raise ValueError('Unexpected runtime audio entry: ' + name)
    effects = {Path(name).stem: 'rongxia/' + path for name, path in paths.items() if name.startswith('sfx/')}
    yield 'sfx/index.json', json.dumps(effects, separators=(',', ':')).encode('utf-8')


def packed_music(media):
    index = json.loads((media / "music.json").read_text("utf-8"))
    names = {"lobby": ("B001", "MusicEx_Welcome.mp3"), "table": ("B002", "MusicEx_Normal.mp3"),
             "urgent": ("B003", "MusicEx_Normal2.mp3"), "win": ("B004", "MusicEx_Win.mp3"),
             "lose": ("B005", "MusicEx_Lose.mp3")}
    require(index["version"] == 1 and index["origin"] == "supplied-local"
            and set(index["tracks"]) == set(names), "Unexpected music index")
    with ZipFile(media / "music.zip") as bundle:
        expected = {item[1] for item in names.values()}
        require(len(bundle.infolist()) == len(expected) and set(bundle.namelist()) == expected,
                "Unexpected music archive")
        for scene, (row, filename) in names.items():
            entry = index["tracks"][scene]
            require(entry["file"] == filename and entry["row"] == row
                    and entry["loop"] == (scene not in ("win", "lose"))
                    and 500 <= entry["durationMs"] <= 600000, "Wrong music mapping or duration")
            require(1000 < bundle.getinfo(filename).file_size == entry["bytes"] < 15000000,
                    "Unexpected music size")
            data = bundle.read(filename)
            require(data.startswith(b"ID3") or (data[0] == 255 and data[1] & 224 == 224),
                    "Invalid music recording")
            require(sha256(data).hexdigest() == entry["sha256"], "Music digest mismatch")
            yield "music/" + filename, data
    yield "music/index.json", json.dumps({key: track["file"] for key, track in index["tracks"].items()},
                                         separators=(",", ":")).encode("utf-8")


def check_jokers(deck):
    # TableArt draws these narrow marks beside the illustration. Check each
    # letter band independently so a cropped or stretched J cannot pass.
    for x, width, red in [(176, 32, False), (212, 31, True)]:
        bands = []
        for letter in range(5):
            pixels = []
            for row in range(35):
                offset = ((192 + 35 * letter + row) * 1024 + x) * 4
                for col in range(width):
                    i = offset + 4 * col
                    if deck[i + 3] > 127:
                        pixels.append((row, col))
                        require((deck[i] > deck[i + 1] + 70) == red, "Wrong JOKER color")
            require(len(pixels) >= 200 and pixels[-1][0] - pixels[0][0] >= 24, "Incomplete JOKER strip")
            bands.append(tuple(pixels))
        require(len(set(bands)) == 5, "Repeated letter in JOKER strip")


def packed_art(media):
    sizes = {"deck.rgba": 1024 * 512 * 4, "table.rgba": 1024 * 1024 * 4, "lobby_sky.webp": 800_000, "Terrace.jpg": 1_000_000,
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
            if info.filename == "table.rgba":
                require(len(data) == sizes['table.rgba'], 'Unexpected table sprite dimensions')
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
        elif name.endswith(".rgba"):
            path = target / name
        else:
            uuid = json.loads((ROOT / "client/assets" / (name + ".meta")).read_text("utf-8"))["uuid"]
            path = build / "assets/main/native" / uuid[:2] / (uuid + Path(name).suffix)
            require(path.is_file(), f"Missing Cocos texture for {name}")
        path.write_bytes(data)
    print(f"Installed and verified {count} game audio entries and six textures")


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
        actual = {p for p in apk.namelist() if p.startswith(("assets/rongxia/media/", "assets/rongxia/voice/", "assets/rongxia/sfx/",
                                                           "assets/rongxia/music/"))}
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
            if name.endswith(".rgba"):
                require(apk.read("assets/rongxia/" + name) == data, "Wrong active atlas: " + name)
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
