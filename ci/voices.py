"""Render the Mandarin lines offline. Android builds only copy the finished WAVs.

Use NumPy and prebuilt sherpa-onnx 2.0.4 with the sherpa-onnx Kokoro v1.1-zh
release specified in NOTICE.md. No model, network service or TTS engine ships.
Run from the repository root: python ci/voices.py path/to/kokoro-multi-lang-v1_1
"""
import argparse
import json
from pathlib import Path
import tempfile
import wave

import numpy as np
import sherpa_onnx as sherpa

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "client/android/voice"
RATE = 24000
RANKS = dict(zip("3 4 5 6 7 8 9 10 j q k a 2".split(), "三四五六七八九十勾圈K尖二"))
PLAYER, OPPONENT = 3, 59  # zf_001 and zm_010 in the v1.1-zh export


def script():
    for group, prefix, speed in [("single", "一张", 1.16), ("pair", "对", 1.03), ("triple", "三个", 1.10)]:
        for rank, syllable in RANKS.items():
            yield f"vo_{group}_{rank}", prefix + syllable, speed
    yield "vo_single_big", "大王", 1.08
    yield "vo_single_small", "小王", 1.08
    for key, line in [
        ("triplesingle", "三带一"), ("triplepair", "三带一对"), ("straight", "顺子"),
        ("pairs", "连对"), ("plane", "飞机"), ("planesingles", "飞机带单"),
        ("planepairs", "飞机带对"), ("foursingles", "四带二"), ("fourpairs", "四带两对"),
        ("bomb", "炸弹"), ("rocket", "看我的王炸")
    ]:
        yield "vo_" + key, line, 1.12 if len(line) > 2 else 1.065
    yield "vo_left_2", "我只剩两张牌了", 1.24
    yield "vo_left_1", "我就剩一张牌了", 1.24
    yield "vo_cpu_straight", "顺子", 1.03
    yield "vo_cpu_pair_a", "对尖", 1.03
    yield "vo_cpu_pair_2", "对二", 1.03


def lexicon(folder, target):
    # Use the model's Bopomofo and IPA tokens. Keep poker's 大王 (da4, not dai4),
    # tone changes in 一张 and 我只, and familiar poker pronunciations.
    words = {line.split(" ", 1)[0]: line.split(" ", 1)[1] for line in
             (folder / "lexicon-zh.txt").read_text("utf8").splitlines() if " " in line}
    keys = set("".join(line for _, line, _ in script())) - set("K")
    chosen = {key: words[key] for key in sorted(keys)}
    chosen.update({
        "我只": "我 2 ㄓ 十 3", "一张": "ㄧ 4 ㄓ ㄤ 1", "一对": "ㄧ 2 ㄉ 为 4",
        "k": "ㄎ ㄟ 1",
    })
    target.write_text("".join(key + " " + value + "\n" for key, value in chosen.items()), "utf8")


def master(y):
    # Strip the studio lead-in. Retain the soft attack, consonants and release.
    voiced = np.where(np.abs(y) > np.abs(y).max() * .013)[0]
    y = y[max(voiced[0] - 500, 0):voiced[-1] + 1000]
    y = .92 * np.tanh(y * (.193 / np.sqrt(np.mean(y * y))))
    y[:72] *= np.linspace(0, 1, 72) ** 2
    y[-336:] *= np.linspace(1, 0, 336) ** 2
    return np.rint(np.pad(y, (240, 720)) * 32767).astype("<i2")


def render(folder, output, names):
    output.mkdir(parents=True, exist_ok=True)
    lines = {}
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "poker.txt"
        lexicon(folder, path)
        model = sherpa.OfflineTtsKokoroModelConfig(
            model=str(folder / "model.onnx"), voices=str(folder / "voices.bin"),
            tokens=str(folder / "tokens.txt"), lexicon=str(path))
        voice = sherpa.OfflineTts(sherpa.OfflineTtsConfig(
            model=sherpa.OfflineTtsModelConfig(kokoro=model, num_threads=1)))
        assert voice.sample_rate == RATE and voice.num_speakers == 103
        for key, line, speed in script():
            lines[key] = line
            if names and key not in names:
                continue
            speaker = OPPONENT if key.startswith("vo_cpu_") else PLAYER
            audio = voice.generate(line + "！", sid=speaker, speed=speed)
            pcm = master(np.array(audio.samples))
            with wave.open(str(output / (key + ".wav")), "wb") as stream:
                stream.setparams((1, 2, RATE, len(pcm), "NONE", "not compressed"))
                stream.writeframes(pcm.tobytes())
            print(f"{key:20} {len(pcm) / RATE:.3f}s  {line}", flush=True)
    (output / "lines.json").write_text(json.dumps(lines, ensure_ascii=False, indent=2) + "\n", "utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("model", type=Path)
    parser.add_argument("names", nargs="*")
    parser.add_argument("--output", type=Path, default=OUT)
    args = parser.parse_args()
    render(args.model, args.output, set(args.names))
