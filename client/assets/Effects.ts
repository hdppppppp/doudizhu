import type { Combo } from './Practice';

export const landing = {
    single: 'single', pair: 'pair', triple: 'triple', tripleSingle: 'attached', triplePair: 'attached',
    straight: 'run', pairs: 'chain', plane: 'plane', planeSingles: 'plane', planePairs: 'plane',
    fourSingles: 'quad', fourPairs: 'quad', bomb: 'blast', rocket: 'blast',
} as const;
export type Sound = typeof landing[Combo] | 'pick' | 'drop' | 'throw' | 'pass' | 'invalid'
    | 'deal' | 'fuse' | 'rocket' | 'two' | 'one' | 'stop';
export type Animation = 'straight' | 'pair' | 'bomb' | 'rocket' | 'basic';

export function animation(type: Combo): Animation {
    if (type === 'rocket' || type === 'bomb' || type === 'pair') return type;
    return ['straight', 'pairs', 'plane', 'planeSingles', 'planePairs'].includes(type) ? 'straight' : 'basic';
}

export type SoundCue = { at: number, name: Sound };

// Maintain one instance per seat per deal. Only a committed decrease can alert.
// A replay, duplicate snapshot or jump from 3 to 0 never creates phantom calls.
export class CountAlert {
    private last: number;
    constructor(count: number) { this.last = count; }

    commit(remaining: number, replay = false): 'one' | 'two' | null {
        if (replay || remaining >= this.last || remaining < 0 || !Number.isInteger(remaining)) return null;
        this.last = remaining;
        return remaining === 1 ? 'one' : remaining === 2 ? 'two' : null;
    }
}

export function playSounds(combo: Combo, hit: number, alert: 'one' | 'two' | null, reduced: boolean): SoundCue[] {
    const list: SoundCue[] = [];
    const heavy = combo === 'bomb' || combo === 'rocket';
    if (!reduced) {
        list.push({ at: 0, name: 'throw' });
        if (heavy) list.push({ at: .101, name: combo === 'bomb' ? 'fuse' : 'rocket' });
    }
    const at = reduced ? 0 : hit;
    list.push({ at, name: landing[combo] });
    if (alert) list.push({ at: at + (heavy ? .38 : .155), name: alert });
    return list;
}

// Audio has its own time base. Skipping motion never plays every cue in one frame.
export class CuePlayer {
    private queue: SoundCue[] = [];
    private time = 0;
    private send: (name: Sound) => void;
    constructor(send: (name: Sound) => void) { this.send = send; }

    play(cues: SoundCue[]) {
        this.queue = cues;
        this.time = 0;
        this.tick(0);
    }

    tick(dt: number) {
        if (this.queue.length === 0) return;
        this.time += dt;
        while (this.queue.length && this.queue[0].at <= this.time) {
            const cue = this.queue.shift()!;
            if (this.time - cue.at > .14 && (cue.name === 'fuse' || cue.name === 'rocket')) continue;
            this.send(cue.name);
        }
    }

    clear() {
        this.queue = [];
        this.send('stop');
    }
}
