"""Prepare the Android skin from the supplied picture index. Requires Pillow."""

import argparse
import csv
import hashlib
import io
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from PIL import Image, ImageChops, ImageEnhance, ImageOps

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


def deck_art(index):
    deck = Image.new("RGBA", (1024, 512))
    ranks = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]
    for y, color in [(0, "hei"), (64, "hong")]:
        for col, rank in enumerate(ranks):
            image = index.card(f"LargeCard_commom_shuzi_{color}_{rank}")
            aligned(deck, image, (col * 64 + 4, y + 2, 56, 60))
    for col in range(4):
        image = index.card(f"LargeCard_huase_{col + 1}")
        aligned(deck, image, (col * 64 + 7, 135, 50, 50))
    # Keep the source paper, compact kitty faces, backs and both *whole*
    # vertical JOKER strips at native resolution. See TableArt.loadFrames.
    for x, key, size in [(0, "S06605", (171, 225)), (176, "S06617", (32, 176)),
                         (212, "S06542", (31, 176)), (252, "S07305", (48, 63)),
                         (304, "S07250", (48, 63))]:
        tile = index.image(key)
        if tile.size != size:
            raise ValueError(f"Unexpected card art dimensions for {key}")
        deck.paste(tile, (x, 192))
    # A white gutter keeps all five letters readable against the illustration,
    # including in a 20-card hand. The art is revealed as the card separates.
    for x, key in [(368, "S06561"), (496, "S06612")]:
        figure = index.image(key).resize((116, 156), LANCZOS)
        fade = Image.new("L", (116, 1))
        fade.putdata([min(255, max(0, (col - 25) * 10)) for col in range(116)])
        figure.putalpha(ImageChops.multiply(figure.getchannel("A"), fade.resize(figure.size)))
        deck.paste(figure, (x, 354))
    # Crop the two head-and-shoulders portraits from the indexed lobby artwork.
    seats = index.image("S00615")
    for x, crop in [(368, (0, 0, 125, 148)), (528, (120, 5, 240, 153))]:
        aligned(deck, seats.crop(crop), (x, 192, 160, 160))
    blue = index.image("S00694").resize((316, 104), LANCZOS)
    hint = ImageEnhance.Brightness(blue).enhance(1.27)
    for y, image in [(140, blue), (254, hint), (368, index.image("S00692").resize((316, 104), LANCZOS))]:
        deck.paste(image, (704, y))
    return deck


def table_skin(index):
    """Pack only reviewed UI sprites; keep source IDs and digest checks."""
    spec = json.loads((ROOT / 'ci/table-skin.json').read_text('utf-8'))
    atlas = Image.new('RGBA', (1024, 1024))
    frames = {}
    x = y = row_height = 2
    for key, (source, w, h, *options) in spec.items():
        if w + 4 > atlas.width or h + 4 > atlas.height:
            raise ValueError(f'Table sprite exceeds its atlas: {key}')
        if x + w + 2 > atlas.width:
            x = 2
            y += row_height + 4
            row_height = 0
        if y + h + 2 > atlas.height:
            raise ValueError('Reviewed table sprites exceed their atlas')
        image = index.image(source)
        tile = Image.new('RGBA', (w, h))
        if key == 'settlementBg':
            # The lower strip belongs to the source game's footer. Use its backdrop only.
            tile = ImageOps.fit(image.crop((0, 0, image.width, image.height - 120)), (w, h), LANCZOS)
        elif options == ['avatar']:
            # Use the supplied portrait mask rather than approximating its contour.
            aligned(tile, index.image('S06689'), (0, 0, w, h))
            aligned(tile, image, (7, 7, w - 14, h - 14))
            mask = index.image('S06693').getchannel('A').resize((w, h), LANCZOS)
            tile.putalpha(ImageChops.multiply(tile.getchannel('A'), mask))
        else:
            aligned(tile, image, (0, 0, w, h), trim=key not in ('footer', 'walletBg', 'settlementBg'))
        atlas.paste(tile, (x, y))
        frames[key] = [x, y, w, h]
        x += w + 4
        row_height = max(row_height, h)
    module = '// Generated by ci/game-art.py from the reviewed local image index.\n'
    module += 'export const skinSize = 1024;\nexport const skinFrames = ' + json.dumps(frames, indent=4) + ' as const;\n'
    (ROOT / 'client/assets/TableSkin.ts').write_text(module, encoding='utf-8', newline='\n')
    return atlas


def collect(source, output):
    index = ImageIndex(source / "图片")
    sky = ImageOps.fit(index.image("P01118").convert("RGB"), (2700, 1080), LANCZOS, centering=(.5, .48))
    table = ImageOps.fit(index.image("P00855").convert("RGB"), (1760, 720), LANCZOS, centering=(.5, .47))
    # Lower the backdrop contrast where the gold and cream live labels sit.
    table = ImageEnhance.Brightness(table).enhance(.83)
    deck = deck_art(index)
    skin = table_skin(index)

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
        "table.rgba": skin.tobytes(),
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
    args = parser.parse_args()
    collect(args.source, args.media)
