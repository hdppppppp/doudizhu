import { Color, Node, Rect, Size, Sprite, SpriteFrame, UITransform } from 'cc';
import type { Animation } from './Effects';
import { center, impact, mix, out, pose, projectile, tableX, tableY, unit } from './Motion';
import type { Pose } from './Motion';

// Original sprites, packed into one texture. All coordinates use the board's
// top-left origin. The halo and shock wave go behind the cards, glints above.
const tiles = {
    ring: [0, 0, 512, 512], star: [512, 0, 128, 128], halo: [640, 0, 128, 128],
    dot: [768, 0, 128, 128], diamond: [896, 0, 128, 128],
    sweep: [512, 128, 512, 128], tail: [512, 256, 512, 128], ray: [512, 384, 512, 128],
};
type Tile = keyof typeof tiles | number;
const pi = Math.PI;
const pulse = (t: number) => t <= 0 || t >= 1 ? 0 : Math.sin(pi * t);

class Sprites {
    private cursor = 0;
    private visible = 0;
    private pool: Sprite[] = [];
    private shade = new Color(255, 255, 255, 255);
    private frames: Map<Tile, SpriteFrame>;

    constructor(parent: Node, length: number, frames: Map<Tile, SpriteFrame>) {
        this.frames = frames;
        for (let i = 0; i < length; i++) {
            const node = new Node('Spark');
            node.active = false;
            node.layer = parent.layer;
            node.parent = parent;
            node.addComponent(UITransform).setContentSize(64, 64);
            const sprite = node.addComponent(Sprite);
            sprite.sizeMode = Sprite.SizeMode.CUSTOM;
            this.pool.push(sprite);
        }
    }

    draw(tile: Tile, x: number, y: number, w: number, h: number, angle: number, alpha: number, shadow = false) {
        if (alpha < .01 || this.cursor === this.pool.length) return;
        const sprite = this.pool[this.cursor++];
        const frame = this.frames.get(tile)!;
        if (sprite.spriteFrame !== frame) sprite.spriteFrame = frame;
        const node = sprite.node;
        node.setPosition(x - center, 360 - y, 0);
        node.setScale(w / 64, h / 64, 1);
        node.angle = angle;
        this.shade.set(shadow ? 4 : 255, shadow ? 19 : 255, shadow ? 25 : 255, Math.round(255 * unit(alpha)));
        sprite.color = this.shade;
        if (!node.active) node.active = true;
    }

    flush() {
        for (let i = this.cursor; i < this.visible; i++) this.pool[i].node.active = false;
        this.visible = this.cursor;
        this.cursor = 0;
    }
}

export class PlayFlare {
    private frames = new Map<Tile, SpriteFrame>();
    private back: Sprites;
    private front: Sprites;
    private ball = pose();

    constructor(below: Node, above: Node, atlas: SpriteFrame, burst: SpriteFrame) {
        for (const key of Object.keys(tiles) as (keyof typeof tiles)[]) {
            const [x, y, w, h] = tiles[key];
            const frame = new SpriteFrame();
            frame.reset({ texture: atlas.texture, rect: new Rect(x, y, w, h), originalSize: new Size(w, h) }, true);
            this.frames.set(key, frame);
        }
        // Eighteen fire/smoke drawings, a brass-capped bomb and a rocket.
        for (let i = 0; i < 20; i++) {
            const frame = new SpriteFrame();
            const rect = new Rect(i % 4 * 384, Math.floor(i / 4) * 256, 384, 256);
            frame.reset({ texture: burst.texture, rect, originalSize: new Size(384, 256) }, true);
            this.frames.set(i, frame);
        }
        this.back = new Sprites(below, 26, this.frames);
        this.front = new Sprites(above, 26, this.frames);
    }

    clear() { this.back.flush(); this.front.flush(); }

    destroy() {
        for (const frame of this.frames.values()) frame.destroy();
        this.frames.clear();
    }

    render(pattern: Animation, elapsed: number, poses: Pose[], sourceX: number, fromSeat = false) {
        const since = elapsed - impact(pattern, poses.length);
        for (const p of poses) {
            const shine = pulse(p.face);
            if (shine > 0) {
                this.back.draw('halo', p.x, p.y + 19, 192, 203, 0, shine * .96);
                this.back.draw('ray', p.x - 5, p.y + 55, 172, 48, 90 + p.angle, shine * .75);
            }
        }
        if (pattern === 'straight') this.straight(since, poses.length);
        else if (pattern === 'pair') this.pair(since);
        else if (pattern === 'bomb' || pattern === 'rocket') {
            if (since < 0 && elapsed >= .101) this.throwObject(sourceX, elapsed, pattern === 'rocket', fromSeat);
            this.bomb(since);
        } else {
            const k = pulse((since + .065) / .218);
            this.back.draw('sweep', center, tableY + 44, 90 + 76 * poses.length, 32, 0, k * .82);
        }
        this.back.flush();
        this.front.flush();
    }

    private straight(seconds: number, count: number) {
        // A small comet skims over the top edges in the order the cards land.
        const t = unit((seconds + .115) / .37);
        const dx = tableX(count - 1, count) - center + 48;
        const x = mix(center - dx, center + dx, t);
        const y = tableY - 40 - Math.sin(pi * t) * 19;
        const a = pulse(t);
        this.front.draw('tail', x - 87, y + 3, 232, 55, 8 - 16 * t, a);
        this.front.draw('star', x, y, 76, 76, -60 * t, a);
        this.back.draw('sweep', x, tableY + 46, 177, 27, 0, a * .92);
        for (let i = 0; i < count; i++) {
            const r = unit((seconds + .09 - i * (.228 / (count - 1))) / .35);
            const k = pulse(r);
            const cx = tableX(i, count);
            this.back.draw('halo', cx, tableY - 8, 218, 227, 0, k);
            this.front.draw('star', cx - 22, tableY - 38 - out(r) * 26, 35, 46, r * 56, k);
            this.front.draw('diamond', cx + 19, tableY + 41 + r * 21, 14, 18, 50 + r * 97, k);
            this.front.draw('dot', cx + 25, tableY - 47 - r * 32, 18, 18, 0, k);
        }
    }

    private pair(seconds: number) {
        // Two mirrored sweeps converge at the join, then leave twin glints.
        const t = unit((seconds + .079) / .32);
        const sparkle = unit((seconds + .015) / .42);
        for (let sign = -1; sign <= 1; sign += 2) {
            const a = pulse(t);
            const x = center + sign * (155 - 119 * out(t));
            this.back.draw('ring', center + sign * 42, tableY, 154 + 64 * t, 132 + 27 * t, sign * t * 26, a);
            this.front.draw('sweep', x, tableY + 39, 132, 34, 0, a);
            const k = pulse(sparkle);
            const sx = center + sign * (64 + out(sparkle) * 30);
            this.front.draw('star', sx, tableY - 36, 58, 62, -sign * 77 * sparkle, k);
            this.front.draw('dot', sx + sign * 9, tableY - 52 - 12 * sparkle, 23, 23, 0, k);
            this.front.draw('diamond', sx + sign * 32, tableY - 14, 12, 21, 90, k);
        }
        this.front.draw('star', center, tableY + 39, 44, 53, 0, pulse(t));
    }

    private throwObject(sourceX: number, elapsed: number, rocket: boolean, fromSeat: boolean) {
        const p = this.ball;
        projectile(p, sourceX, elapsed, rocket, fromSeat);
        const r = -p.angle * pi / 180, s = p.scale;
        const enter = unit((elapsed - .101) / .072);
        const x = p.x, y = p.y;
        this.front.draw('halo', x, y + 36 + 102 * p.face, 298 - p.face * 53, 61, 0, .79 * enter, true);
        this.front.draw(rocket ? 19 : 18, x, y, s * 384, s * 256, p.angle, enter);
        // Burn and scatter at the transformed tip of the fuse, even during the roll.
        const dx = rocket ? 0 : 91, dy = rocket ? 112 : -89;
        const fx = x + s * (dx * Math.cos(r) - dy * Math.sin(r));
        const fy = y + s * (dx * Math.sin(r) + dy * Math.cos(r));
        const fire = (54 + Math.sin(76 * elapsed) * 14) * s;
        this.front.draw('halo', fx, fy, fire * 1.9, fire * 1.9, 0, enter * .87);
        this.front.draw('star', fx, fy, fire, fire, elapsed * 380, enter);
        for (let i = 0; i < 8; i++) {
            const t = (elapsed * 4.1 + i / 8) % 1;
            const a = r + (rocket ? 1.57 : -.72) + 1.42 * Math.sin(i * 13.1);
            const d = s * (12 + 44 * t);
            this.front.draw('dot', fx + d * Math.cos(a), fy + d * Math.sin(a) + t * t * 16,
                10 + i, 10 + i, 0, (1 - t) * enter);
        }
    }

    private bomb(seconds: number) {
        // Local impact only. The board, controls and text never shake or flash.
        if (seconds < -.095) return;
        const charge = unit((seconds + .095) / .155);
        this.back.draw('halo', center, tableY, 520, 289, 0, pulse(charge));
        if (seconds < 0) return;
        if (seconds < .60) {
            const frame = Math.min(17, Math.floor(seconds * 30));
            const zoom = 1 + unit(seconds / .27) * .205;
            this.front.draw(frame, center, tableY, 402 * zoom, 209 * zoom, 0, 1);
        }
        const t = unit(seconds / .51);
        const k = out(t);
        this.back.draw('ring', center, tableY, 115 + k * 532, 75 + k * 134, 0, 1 - t ** 1.45);
        this.back.draw('ring', center, tableY, 68 + k * 452, 67 + k * 110, 0, (1 - t) * .77);
        this.back.draw('sweep', center, tableY, 518 + 215 * k, 142, 0, (1 - t) ** 2);
        for (let i = 0; i < 20; i++) {
            const angle = (i + .45) * pi / 10;
            const cos = Math.cos(angle), sin = Math.sin(angle);
            const r = unit(seconds / (.36 + i % 4 * .085));
            const rad = out(r);
            const x = center + cos * (77 + rad * (197 + i % 3 * 31));
            const y = tableY + sin * (28 + rad * (36 + (i % 3) * 10)) + 18 * r * r;
            const tail = ((1 - r) * 141 + 17) * Math.hypot(cos, sin * .38);
            const theta = Math.atan2(sin * .38, cos);
            this.back.draw('ray', x - Math.cos(theta) * tail * .35, y - Math.sin(theta) * tail * .35,
                tail, 27 + 6 * (i % 3), -theta * 180 / pi, (1 - r) * .95);
            const size = (i % 3 === 0 ? 42 : 21) * (1 - .51 * r);
            this.front.draw(i % 3 === 0 ? 'star' : i % 2 ? 'diamond' : 'dot',
                x, y, size, size, -r * 175 + i * 51, pulse(r) ** .63);
        }
    }
}
