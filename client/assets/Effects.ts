import type { Combo } from './Practice';

export const landing = {
    single: 'single', pair: 'pair', triple: 'triple', tripleSingle: 'attached', triplePair: 'attached',
    straight: 'run', pairs: 'chain', plane: 'plane', planeSingles: 'plane', planePairs: 'plane',
    fourSingles: 'quad', fourPairs: 'quad', bomb: 'blast', rocket: 'rocketBlast',
} as const;
export type Voice = `vo_${string}`;
export type Sound = typeof landing[Combo] | 'pick' | 'drop' | 'throw' | 'pass' | 'invalid'
    | 'deal' | 'endgameDeal' | 'fuse' | 'rocket' | 'uiClick' | 'uiBack' | Voice | 'stop' | 'stopVoice' | 'stopEffects';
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

// Called only after the move is legal, while the selected cards are still in the hand.
// The three rank-specific combinations have a single rank, regardless of suit or order.
export function callout(combo: Combo, firstCard: string): Voice {
    const group = combo.toLowerCase();
    if (combo !== 'single' && combo !== 'pair' && combo !== 'triple') return `vo_${group}`;
    const rank = firstCard.slice(0, -1).toLowerCase();
    return `vo_${group}_${rank === '大' ? 'big' : rank === '小' ? 'small' : rank}`;
}

export function dealSounds(lead: readonly string[], replay = false, endgame = false): SoundCue[] {
    if (replay) return [];
    const cues: SoundCue[] = [{ at: 0, name: endgame ? 'endgameDeal' : 'deal' }];
    if (lead.length) {
        const combo = lead.length === 2 ? 'pair' : 'straight';
        const line = callout(combo, lead[0]);
        cues.push({ at: .05, name: `vo_cpu_${line.slice(3)}` }, { at: .27, name: landing[combo] });
    }
    return cues;
}

// Leave a short breath after the longest spoken line in each family. Tests check
// these intervals against the actual decoded PCM lengths, including reduced motion.
export function alertTime(combo: Combo, hit: number) {
    if (combo === 'bomb') return Math.max(.81, hit + .38);
    if (combo === 'rocket') return 1.25;
    if (combo === 'single' || combo === 'triple' || combo === 'tripleSingle' || combo === 'fourSingles') return .96;
    if (combo === 'triplePair' || combo === 'fourPairs' || combo === 'planeSingles' || combo === 'planePairs') return 1.14;
    return .78;
}

export function playSounds(combo: Combo, card: string, hit: number, alert: 'one' | 'two' | null,
                           reduced: boolean, opponentsPass = false, speechSeconds = 0): SoundCue[] {
    const list: SoundCue[] = [{ at: 0, name: callout(combo, card) }];
    const heavy = combo === 'bomb' || combo === 'rocket';
    if (!reduced) {
        list.push({ at: 0, name: 'throw' });
        if (heavy) list.push({ at: .101, name: combo === 'bomb' ? 'fuse' : 'rocket' });
    }
    const at = reduced ? 0 : hit;
    list.push({ at, name: landing[combo] });
    if (opponentsPass) list.push({ at: at + (heavy ? .254 : .061), name: 'pass' });
    if (alert) list.push({ at: Math.max(alertTime(combo, at), speechSeconds + .07),
        name: alert === 'two' ? 'vo_left_2' : 'vo_left_1' });
    return list;
}

// Audio has its own time base. Skipping motion never plays every cue in one frame.
export class CuePlayer {
    private queue: SoundCue[] = [];
    private time = 0;
    private send: (name: Sound) => void;
    constructor(send: (name: Sound) => void) { this.send = send; }

    play(cues: SoundCue[], voiceOn = true, effectsOn = true) {
        // A new accepted move replaces any outdated count from the previous move.
        this.queue = cues.filter(cue => cue.name.startsWith('vo_') ? voiceOn : effectsOn);
        this.time = 0;
        this.tick(0);
    }

    mute(voice: boolean) {
        this.queue = this.queue.filter(cue => cue.name.startsWith('vo_') !== voice);
        this.send(voice ? 'stopVoice' : 'stopEffects');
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
