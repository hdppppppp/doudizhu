"""Prepare the skin locally with Pillow and Noto Sans SC Variable. CI uses the baked atlas."""

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from PIL import Image, ImageDraw, ImageEnhance, ImageFont, ImageOps

ROOT = Path(__file__).resolve().parents[1]
MEDIA = ROOT / "client/android/media"
LANCZOS = Image.Resampling.LANCZOS


class ImageIndex:
    def __init__(self, folder):
        self.folder = folder.resolve()
        with (folder / "图片对照表.csv").open(encoding="utf-8-sig", newline="") as stream:
            self.rows = {row["编号"]: row for row in csv.DictReader(stream)}
        self.large_card = {r["原名或帧名"]: key for key, r in self.rows.items() if r["原图编号"] == "P03723"}
        self.used = {}

    def image(self, key):
        row = self.rows[key]
        path = (self.folder / row["包内相对路径"]).resolve()
        if not path.is_relative_to(self.folder):
            raise ValueError(f"Unexpected asset path for {key}")
        data = path.read_bytes()
        digest = hashlib.sha256(data).hexdigest()
        if len(data) != int(row["文件字节数"]) or digest != row["SHA-256"].lower():
            raise ValueError(f"Wrong picture digest for {key}")
        image = Image.open(io.BytesIO(data))
        if image.size != (int(row["宽 px"]), int(row["高 px"])):
            raise ValueError(f"Wrong dimensions for {key}")
        self.used[key] = digest
        return image.convert("RGBA")

    def card(self, key):
        return self.image(self.large_card[key])


def aligned(canvas, image, bounds, trim=True):
    x, y, w, h = bounds
    if trim:
        image = image.crop(image.getchannel("A").getbbox())
    image = ImageOps.contain(image, (w, h), LANCZOS)
    canvas.alpha_composite(image, (x + (w - image.width) // 2, y + (h - image.height) // 2))


def encoded(image, ext, **options):
    result = io.BytesIO()
    image.save(result, ext, **options)
    return result.getvalue()


def joker_marks(deck, font_path):
    # TableArt.symbols uses two square slots per card. A single letter from the
    # vertical JOKER strip is indistinguishable from a jack in an overlapping hand.
    # Match the Chinese marks in RulesView and in the untextured card renderer.
    font = ImageFont.truetype(str(font_path), 256)
    font.set_variation_by_axes([780])
    black, red = "#221c2b", "#c41621"
    for x, char, color in [(256, "小", black), (320, "大", red), (384, "王", black), (448, "王", red)]:
        tile = Image.new("RGBA", (320, 320))
        ImageDraw.Draw(tile).text((160, 160), char, font=font, anchor="mm", fill=color)
        # Keep both strokes and antialiasing inside the exposed 53-pixel strip.
        aligned(deck, tile, (x + 7, 135, 50, 50))


def deck_art(index, joker_font):
    deck = Image.new("RGBA", (1024, 512))
    ranks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
    for y, color in [(0, "hei"), (64, "hong")]:
        for col, rank in enumerate(ranks):
            image = index.card(f"LargeCard_commom_shuzi_{color}_{rank}")
            aligned(deck, image, (col * 64 + 4, y + 2, 56, 60))
    for col in range(4):
        image = index.card(f"LargeCard_huase_{col + 1}")
        aligned(deck, image, (col * 64 + 7, 135, 50, 50))
    joker_marks(deck, joker_font)
    for x, key in [(0, "S06605"), (184, "S06588")]:
        deck.paste(index.image(key).resize((184, 300), LANCZOS), (x, 192))
    # Crop the two head-and-shoulders portraits from the indexed lobby artwork.
    seats = index.image("S00615")
    for x, crop in [(368, (0, 0, 125, 148)), (528, (120, 5, 240, 153))]:
        aligned(deck, seats.crop(crop), (x, 192, 160, 160))
    blue = index.image("S00694").resize((316, 104), LANCZOS)
    hint = ImageEnhance.Brightness(blue).enhance(1.27)
    for y, image in [(140, blue), (254, hint), (368, index.image("S00692").resize((316, 104), LANCZOS))]:
        deck.paste(image, (704, y))
    return deck


def collect(source, output, joker_font):
    index = ImageIndex(source / "图片")
    sky = ImageOps.fit(index.image("P01118").convert("RGB"), (2700, 1080), LANCZOS, centering=(.5, .48))
    table = ImageOps.fit(index.image("P00855").convert("RGB"), (1760, 720), LANCZOS, centering=(.5, .47))
    # Lower the backdrop contrast where the gold and cream live labels sit.
    table = ImageEnhance.Brightness(table).enhance(.83)
    deck = deck_art(index, joker_font)

    # Keep the timed frames and flight path. Overlay the supplied impact art
    # on the peak frames, and give the rocket its original sprite.
    burst = Image.open(ROOT / "client/assets/Burst.png").convert("RGBA")
    flash = index.image("P01310")
    for frame, alpha in [(1, .24), (2, .68), (3, .62), (4, .42), (5, .23)]:
        x, y = frame % 4 * 384, frame // 4 * 256
        layer = flash.copy()
        layer.putalpha(layer.getchannel("A").point(lambda value: round(value * alpha)))
        aligned(burst, layer, (x + 18, y, 348, 256))
    burst.paste((0, 0, 0, 0), (1152, 1024, 1536, 1280))
    aligned(burst, index.image("P01098"), (1244, 1030, 200, 218))

    flare = Image.open(ROOT / "client/assets/Flare.png").convert("RGBA")
    flare.paste((0, 0, 0, 0), (512, 256, 1024, 384))
    flare.paste(index.image("P01329").resize((512, 128), LANCZOS), (512, 256))

    entries = {
        "lobby_sky.webp": encoded(sky, "WEBP", quality=91, method=3),
        "Terrace.jpg": encoded(table, "JPEG", quality=94, subsampling=0),
        "deck.rgba": deck.tobytes(),
        "Flare.png": encoded(flare, "PNG"),
        "Burst.png": encoded(burst, "PNG"),
    }
    output.mkdir(parents=True, exist_ok=True)
    with ZipFile(output / "art.zip", "w") as archive:
        for name, data in sorted(entries.items()):
            entry = ZipInfo(name)
            entry.compress_type = ZIP_DEFLATED
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, data, compresslevel=6)
    (output / "art.json").write_text(json.dumps({
        "sources": index.used, "entries": {name: hashlib.sha256(data).hexdigest() for name, data in entries.items()},
    }, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n")
    print(f"Selected {len(index.used)} indexed images for {len(entries)} Android textures")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("--media", type=Path, default=MEDIA)
    parser.add_argument("--joker-font", default="NotoSansSC-VF.ttf", help="Noto Sans SC variable font file")
    args = parser.parse_args()
    collect(args.source, args.media, args.joker_font)
