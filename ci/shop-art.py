"""Export the storefront and its avatar previews from the local picture index."""
import argparse
import hashlib
from importlib.util import module_from_spec, spec_from_file_location
import json
from pathlib import Path

from PIL import Image, ImageDraw, ImageOps

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'client/android/res/drawable-nodpi'
spec = spec_from_file_location('game_art', Path(__file__).with_name('game-art.py'))
game = module_from_spec(spec)
spec.loader.exec_module(game)


def collect(source):
    index = game.ImageIndex(source / '图片')
    entries = {}

    def save(name, image):
        data = game.encoded(image, 'WEBP', lossless=True, method=6)
        filename = 'shop_' + name + '.webp'
        (ART / filename).write_bytes(data)
        entries[filename] = hashlib.sha256(data).hexdigest()

    # Only the storefront, without the original caption. Add the cart to its sign.
    icon = index.image('S02275').crop((6, 6, 94, 67)).resize((176, 122), game.LANCZOS)
    cart = index.image('S00045').crop((31, 20, 96, 84))
    cart.putalpha(cart.getchannel('B').point(lambda value: max(0, min(255, (value - 110) * 4))))
    game.aligned(icon, cart, (58, 57, 60, 44))
    save('icon', icon)

    for name, key in [('round', 'S00450'), ('day', 'S06759'), ('gift', 'P01508'), ('bean', 'S00592')]:
        image = index.image(key)
        square = Image.new('RGBA', (max(image.size),) * 2)
        game.aligned(square, image, (0, 0, *square.size))
        save(name, square)
    for name, key in [('blue', 'P01388'), ('gold', 'P02610'), ('purple', 'P03106'), ('pink', 'P00801')]:
        save(name, index.image(key))

    # Use the same composed portrait on the detail pane and wherever it is worn.
    portrait = ART / 'lobby_user.webp'
    avatar = ImageOps.fit(Image.open(portrait).convert('RGBA'), (100, 100), game.LANCZOS)
    mask = Image.new('L', avatar.size)
    ImageDraw.Draw(mask).ellipse((0, 0, 99, 99), fill=255)
    avatar.putalpha(mask)
    for name, key in [('lotus', 'P00310'), ('neon', 'P00557'), ('bunny', 'P02799')]:
        frame = index.image(key)
        save(name, frame)
        preview = Image.new('RGBA', frame.size)
        preview.alpha_composite(avatar, (10, 10))
        preview.alpha_composite(frame)
        save(name + '_avatar', preview)
    sources = {**index.used, portrait.name: hashlib.sha256(portrait.read_bytes()).hexdigest()}
    (ROOT / 'ci/shop-art.json').write_text(json.dumps({'sources': sources, 'entries': entries},
        indent=2, sort_keys=True) + '\n', encoding='utf-8', newline='\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    collect(parser.parse_args().source)
