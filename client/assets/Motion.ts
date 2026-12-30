import type { Animation } from './Effects';

export const handY = 570, tableY = 280, center = 640;
export const handX = (index: number, count: number, distance: number) =>
    center + (index - (count - 1) / 2) * distance;
export const tableSpacing = (count: number) => Math.min(71, 710 / Math.max(1, count - 1));
export const tableX = (index: number, count: number) => handX(index, count, tableSpacing(count));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const unit = (t: number) => Math.min(1, Math.max(0, t));
export const smooth = (t: number) => t * t * (3 - 2 * t);
export const out = (t: number) => 1 - (1 - t) ** 3;
export const travel = { straight: .276, pair: .31, bomb: .336, basic: .252, rocket: .315 };
export const stagger = (pattern: Animation, index: number, count = 5) =>
    pattern === 'straight' ? index * Math.min(.024, .14 / (count - 1)) : 0;
export const impact = (pattern: Animation, count: number) =>
    pattern === 'bomb' ? .705 : pattern === 'rocket' ? .616 : travel[pattern] + stagger(pattern, count - 1, count);
// Keep the captions away from the struck rail, then reveal as the light recedes.
export const captionDelay = { straight: .215, pair: .16, bomb: .439, basic: .065, rocket: .439 };

// The projected ground position and the ballistic height are independent. A
// small roll keeps the lit fuse moving, but does not tilt the card faces.
export function projectile(p: Pose, sourceX: number, elapsed: number, rocket: boolean, fromSeat = false) {
    const t = unit((elapsed - .101) / (impact(rocket ? 'rocket' : 'bomb', 0) - .101));
    const arc = 4 * t * (1 - t);
    const direction = sourceX > center ? -1 : 1;
    p.x = mix(sourceX, center, t) - direction * arc * (fromSeat ? 21 : rocket ? 27 : 104);
    p.y = mix(fromSeat ? seatY : handY - 60, tableY, t) - arc * (fromSeat ? 31 : rocket ? 95 : 116);
    p.scale = .46 + .28 * t + .25 * arc;
    p.angle = rocket ? -direction * (28 - 17 * t) : direction * (41 - 342 * t);
    p.face = arc;
}

export type Pose = { x: number, y: number, angle: number, scale: number, face: number };
export const pose = (): Pose => ({ x: 0, y: 0, angle: 0, scale: 1, face: 0 });
export const seatY = 319;

// One round deals to all three seats. The small lead-in lets the lobby fade clear.
export const dealTiming = { start: .14, interval: .042, flight: .252, settle: .2 };
export const dealStart = (index: number, side = -1) =>
    dealTiming.start + index * dealTiming.interval + (side + 1) * dealTiming.interval / 3;
export const dealDuration = (count: number) =>
    dealStart(Math.max(0, count - 1)) + dealTiming.flight + dealTiming.settle;
export const dealtCount = (elapsed: number, count: number, side = -1) =>
    Math.max(0, Math.min(count, Math.floor((elapsed - dealStart(0, side) - dealTiming.flight + 1e-8) / dealTiming.interval) + 1));

/** Reuse the caller's pose; no per-frame nodes, geometry or temporary vectors. */
export function dealCard(p: Pose, index: number, count: number, distance: number, elapsed: number) {
    const t = unit((elapsed - dealStart(index)) / dealTiming.flight);
    const spread = out(unit((elapsed - dealStart(count - 1) - dealTiming.flight) / dealTiming.settle));
    const x = handX(index, count, distance * mix(.9, 1, spread));
    const move = out(t);
    p.x = mix(center, x, move);
    p.y = mix(tableY, handY, move) - 4 * t * (1 - t) * 32;
    p.angle = (1 - move) * Math.sign(x - center) * 8;
    p.scale = mix(.34, 1, move);
    p.face = smooth(unit((t - .65) / .35));
}

export function dealSeat(p: Pose, side: number, index: number, elapsed: number) {
    const t = unit((elapsed - dealStart(index, side)) / dealTiming.flight);
    const move = out(t);
    p.x = mix(center, side === 0 ? 176 : 1104, move);
    p.y = mix(tableY, 252, move) - 4 * t * (1 - t) * 22;
    p.angle = (side === 0 ? -1 : 1) * Math.sin(Math.PI * t) * 12;
    p.scale = mix(.34, .30, move);
    p.face = 0;
}

export const pickupDuration = .43;
export function pickupCard(p: Pose, index: number, sourceX: number, targetX: number, sourceY: number, elapsed: number,
                           targetY = handY, targetScale = 1) {
    const t = unit((elapsed - index * .06) / .31), move = smooth(t);
    p.x = mix(sourceX, targetX, move);
    p.y = mix(sourceY, targetY, move) - 4 * t * (1 - t) * 24;
    p.angle = Math.sin(Math.PI * t) * Math.sign(targetX - center) * 6;
    p.scale = mix(.324, targetScale, move);
    p.face = 1;
}

// Time is measured from the launch of this card. All paths converge on a single
// readable table layout. The caller retains one Pose per card, including on JSB.
export function flight(p: Pose, pattern: Animation, index: number, count: number,
                       x: number, y: number, seconds: number, fromSeat = false) {
    const target = tableX(index, count);
    const side = (index - (count - 1) / 2) * Math.min(1, 6 / count);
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
    if (fromSeat) {
        // A side player's cards start beside the avatar. Keep the shorter
        // cross-table arc below the kitty and use the small table face.
        p.y = mix(y, tableY, move) - arc * (bomb ? 32 : 22);
        p.scale = mix(.61, 1, move) + arc * .06;
        p.face = 1;
    }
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
