import { native, Node, Rect, Size, Sprite, SpriteFrame, Texture2D, UITransform } from 'cc';
import { handFace, trickFace } from './CardLayout';
import type { Face, Mark } from './CardLayout';
import { mix } from './Motion';
import { skinFrames, skinSize } from './TableSkin';

// A local skin can supply one tightly packed RGBA8 texture. The app never
// fetches art at runtime. The built-in vector table remains fully usable.
const path = 'rongxia/deck.rgba';
const width = 1024, height = 512;
const ranks = ['A', '2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K'];
const suits = ['S', 'H', 'C', 'D'];
export type Marks = { rank: Node, suit: Node, corner?: Node, joker?: boolean };

function position(node: Node, start: Mark, end: Mark, t: number) {
    node.setPosition(mix(start[0], end[0], t), mix(start[1], end[1], t), 0);
    node.setScale(mix(start[2], end[2], t) / 64, mix(start[3], end[3], t) / 64, 1);
}

export class TableArt {
    private texture = new Texture2D();
    private skin?: Texture2D;
    private frames = new Map<string, SpriteFrame>();

    static load(): TableArt | undefined {
        let art: TableArt | undefined;
        try {
            if (!native.fileUtils.isFileExist(path)) return;
            const bytes = native.fileUtils.getDataFromFile(path);
            if (!bytes || bytes.byteLength !== width * height * 4) throw new Error('Unexpected deck size');
            art = new TableArt();
            art.loadFrames(new Uint8Array(bytes));
            art.loadSkin();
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
        tile('paper', 0, 192, 171, 225);
        tile('小', 176, 192, 32, 176);
        tile('大', 212, 192, 31, 176);
        tile('mini', 252, 192, 48, 63);
        tile('back', 304, 192, 48, 63);
        tile('B', 368, 354, 116, 156);
        tile('R', 496, 354, 116, 156);
        tile('left', 368, 192, 160, 160);
        tile('right', 528, 192, 160, 160);
        tile('cool', 704, 140, 316, 104);
        tile('hint', 704, 254, 316, 104);
        tile('gold', 704, 368, 316, 104);
        console.log('[Rongxia] deck loaded ' + this.frames.size);
    }

    private loadSkin() {
        const source = 'rongxia/table.rgba';
        if (!native.fileUtils.isFileExist(source)) return;
        const bytes = native.fileUtils.getDataFromFile(source);
        if (!bytes || bytes.byteLength !== skinSize * skinSize * 4) {
            console.warn('[Rongxia] table skin unavailable');
            return;
        }
        this.skin = new Texture2D();
        this.skin.reset({ width: skinSize, height: skinSize, format: Texture2D.PixelFormat.RGBA8888 });
        this.skin.uploadData(new Uint8Array(bytes));
        for (const [key, [x, y, w, h]] of Object.entries(skinFrames)) {
            const frame = new SpriteFrame();
            frame.reset({ texture: this.skin, rect: new Rect(x, y, w, h), originalSize: new Size(w, h) }, true);
            this.frames.set(key, frame);
        }
        console.log('[Rongxia] table skin loaded ' + Object.keys(skinFrames).length);
    }

    has(key: string) { return this.frames.has(key); }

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

    button(parent: Node, style: 'cool' | 'hint' | 'gold', w: number, h: number) {
        // All three 316 x 104 sprites have a 300 x 88 face at (8, 0).
        // Centre that face on the touch target; the lower shadow stays outside.
        return this.draw(parent, style, 0, -h * 8 / 88, w * 316 / 300, h * 104 / 88);
    }

    paper(parent: Node, w: number, h: number, mini = false, hidden = false) {
        // The original files include soft shadows. Align the opaque area
        // to the hit box, not the transparent margins around the sheet.
        if (mini) return this.draw(parent, hidden ? 'back' : 'mini', 0, -h / 53, w * 48 / 40, h * 63 / 53);
        return this.draw(parent, 'paper', 0, -h * 5.5 / 210, w * 171 / 157, h * 225 / 210);
    }

    symbols(parent: Node, id: string, face: Face = handFace): Marks {
        const suit = id.slice(-1);
        const joker = suit === 'R' || suit === 'B';
        const color = suit === 'D' || suit === 'H' ? 'red' : 'black';
        const rank = (joker ? '' : color) + id.slice(0, -1);
        const marks: Marks = {
            joker,
            suit: this.draw(parent, suit, 0, 0, 64, 64),
            rank: this.draw(parent, rank, 0, 0, 64, 64),
            corner: !joker && face.corner ? this.draw(parent, suit, 0, 0, 64, 64) : undefined,
        };
        this.layout(marks, 0, face);
        return marks;
    }

    layout(marks: Marks, t: number, from: Face = handFace) {
        if (marks.joker) {
            position(marks.suit, from.portrait, trickFace.portrait, t);
            position(marks.rank, from.joker, trickFace.joker, t);
        } else {
            position(marks.rank, from.rank, trickFace.rank, t);
            position(marks.suit, from.suit, trickFace.suit, t);
            if (marks.corner && from.corner) position(marks.corner, from.corner, trickFace.corner!, t);
        }
    }

    destroy() {
        for (const frame of this.frames.values()) frame.destroy();
        this.frames.clear();
        this.texture.destroy();
        this.skin?.destroy();
    }
}
