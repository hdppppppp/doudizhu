import { native, Node, Rect, Size, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';

// A local skin can supply one tightly packed RGBA8 texture. The app never
// fetches art at runtime. The built-in vector table remains fully usable.
const path = 'rongxia/deck.rgba';
const width = 1024, height = 512;
const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const suits = ['S', 'H', 'C', 'D'];

export class TableArt {
    private texture = new Texture2D();
    private frames = new Map<string, SpriteFrame>();

    static load(): TableArt | undefined {
        let art: TableArt | undefined;
        try {
            if (!native.fileUtils.isFileExist(path)) return;
            const bytes = native.fileUtils.getDataFromFile(path);
            if (!bytes || bytes.byteLength !== width * height * 4) throw new Error('Unexpected deck size');
            art = new TableArt();
            art.loadFrames(new Uint8Array(bytes));
            return art;
        } catch (error) {
            art?.destroy();
            console.warn('[Rongxia] deck unavailable', String(error));
            return;
        }
    }

    private loadFrames(data: Uint8Array) {
        this.texture.reset({ width, height, format: Texture2D.PixelFormat.RGBA8888 });
        this.texture.uploadData(data);
        const tile = (key: string, x: number, y: number, w: number, h: number) => {
            const frame = new SpriteFrame();
            frame.reset({ texture: this.texture, rect: new Rect(x, y, w, h), originalSize: new Size(w, h) }, true);
            this.frames.set(key, frame);
        };
        ranks.forEach((rank, index) => {
            tile('black' + rank, index * 64, 0, 64, 64);
            tile('red' + rank, index * 64, 64, 64, 64);
        });
        suits.forEach((id, i) => tile(id, i * 64, 128, 64, 64));
        tile('小', 256, 128, 64, 64);
        tile('大', 320, 128, 64, 64);
        tile('B', 384, 128, 64, 64);
        tile('R', 448, 128, 64, 64);
        tile('paper', 0, 192, 184, 300);
        tile('back', 184, 192, 184, 300);
        tile('left', 368, 192, 160, 160);
        tile('right', 528, 192, 160, 160);
        tile('cool', 704, 140, 316, 104);
        tile('hint', 704, 254, 316, 104);
        tile('gold', 704, 368, 316, 104);
        console.log('[Rongxia] deck loaded ' + this.frames.size);
    }

    draw(parent: Node, key: string, x: number, y: number, w: number, h: number) {
        const node = new Node(key);
        node.layer = parent.layer;
        node.parent = parent;
        node.setPosition(x, y, 0);
        node.addComponent(UITransform).setContentSize(w, h);
        const sprite = node.addComponent(Sprite);
        sprite.sizeMode = Sprite.SizeMode.CUSTOM;
        sprite.spriteFrame = this.frames.get(key)!;
        return node;
    }

    symbols(parent: Node, id: string, size: number) {
        const suit = id.slice(-1);
        const color = suit === 'D' || suit === 'H' ? 'red' : 'black';
        const rank = (suit === 'R' || suit === 'B' ? '' : color) + id.slice(0, -1);
        return {
            rank: this.draw(parent, rank, 0, 0, size, size),
            suit: this.draw(parent, suit, 0, 0, size * .92, size * .92),
        };
    }

    destroy() {
        for (const frame of this.frames.values()) frame.destroy();
        this.frames.clear();
        this.texture.destroy();
    }
}
