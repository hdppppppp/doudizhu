import type { Pattern } from './Hand';

export const handY = 589, tableY = 301, center = 640;
export const handX = (index: number, count: number, distance: number) =>
    center + (index - (count - 1) / 2) * distance;
export const tableX = (index: number, count: number) => handX(index, count, 71);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const unit = (t: number) => Math.min(1, Math.max(0, t));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const out = (t: number) => 1 - (1 - t) ** 3;
export const travel = { straight: .276, pair: .31, bomb: .336 };
export const stagger = (pattern: Pattern, index: number) => pattern === 'straight' ? index * .024 : 0;
export const impact = (pattern: Pattern, count: number) => travel[pattern] + stagger(pattern, count - 1);
// Keep the captions away from the struck rail, then reveal as the light recedes.
export const captionDelay = { straight: .215, pair: .16, bomb: .335 };

export type Pose = { x: number, y: number, angle: number, scale: number, face: number };
export const pose = (): Pose => ({ x: 0, y: 0, angle: 0, scale: 1, face: 0 });

// Time is measured from the launch of this card. All paths converge on a single
// readable table layout. The caller retains one Pose per card, including on JSB.
export function flight(p: Pose, pattern: Pattern, index: number, count: number,
                       x: number, y: number, seconds: number) {
    const target = tableX(index, count);
    const side = index - (count - 1) / 2;
    const t = unit(seconds / travel[pattern]);
    const arc = 4 * t * (1 - t);
    const move = smooth(t);
    const bomb = pattern === 'bomb', pair = pattern === 'pair';
    const sign = Math.sign(target - x);
    // The pair separates before snapping together. A bomb lifts as a compact
    // fan, peaks above its destination and drops with a short, heavier recoil.
    p.x = mix(x, target, move) + arc * (side * (pair ? 69 : bomb ? 9 : 6) - sign * 11);
    p.y = mix(y, tableY, move) - arc * (bomb ? 89 : pair ? 66 : 45)
        + arc * (bomb ? Math.abs(side) * 6 : 0);
    p.angle = arc * (sign * 6 - side * (pair ? 28 : bomb ? 6 : 3));
    p.scale = 1 + arc * (bomb ? .21 : .08);
    p.face = smooth(unit((t - .08) / .86));
    if (t === 1) {
        const settle = unit((seconds - travel[pattern]) / .104);
        const bounce = Math.sin(Math.PI * settle) * (1 - settle);
        p.y = tableY + bounce * (bomb ? 12 : 5);
        p.scale = 1 - bounce * (bomb ? .09 : .045);
    }
}

type Track = { time: number, duration: number, frame: (t: number, seconds: number) => void };

// One track per moving object. Overwriting a track continues from the actual
// rendered pose. No delayed timers survive a new exercise or a scene change.
export class MotionClock {
    private tracks = new Map<object, Track>();
    reduced = false;

    play(key: object, duration: number, frame: Track['frame'], delay = 0) {
        if (this.reduced || duration <= 0) {
            this.tracks.delete(key);
            frame(1, duration);
            return;
        }
        this.tracks.set(key, { time: -delay, duration, frame });
        frame(0, 0);
    }

    tick(dt: number) {
        if (this.tracks.size === 0) return;
        for (const [key, track] of this.tracks) {
            track.time += dt;
            if (track.time <= 0) continue;
            const t = unit(track.time / track.duration);
            if (t === 1) this.tracks.delete(key);
            track.frame(t, Math.min(track.duration, track.time));
        }
    }

    finish() {
        for (const track of this.tracks.values()) track.frame(1, track.duration);
        this.clear();
    }

    clear() { this.tracks.clear(); }
}
