import type { Combo } from './Practice';
import type { TableView } from './Live';

export const landing = {
    single: 'single', pair: 'pair', triple: 'triple', tripleSingle: 'attached', triplePair: 'attached',
    straight: 'run', pairs: 'chain', plane: 'plane', planeSingles: 'plane', planePairs: 'plane',
    fourSingles: 'quad', fourPairs: 'quad', bomb: 'blast', rocket: 'rocketBlast',
} as const;
export type Voice = `vo_${string}`;
export type Sound = typeof landing[Combo] | 'pick' | 'drop' | 'throw' | 'pass' | 'invalid'
    | 'deal' | 'endgameDeal' | 'landlord' | 'alert' | 'score' | 'flip'
    | 'fuse' | 'rocket' | 'uiClick' | 'uiBack' | Voice | 'stop' | 'stopVoice' | 'stopEffects';
export type Animation = 'straight' | 'pair' | 'bomb' | 'rocket' | 'basic';

export function animation(type: Combo): Animation {
    if (type === 'rocket' || type === 'bomb' || type === 'pair') return type;
    return ['straight', 'pairs', 'plane', 'planeSingles', 'planePairs'].includes(type) ? 'straight' : 'basic';
}

export type SoundCue = { at: number, name: Sound };

/** Round transitions are separate from per-play speech, so neither cancels the other. */
export class RoundSounds {
    private previous?: Pick<TableView['game'], 'gameId' | 'deal' | 'version' | 'phase' | 'landlord'>;
    private timerKey = '';
    private timerLast?: number;
    private timerWarned = false;

    accept({ game: g, mySeat }: TableView, recovered = false, reduced = false): SoundCue[] {
        const p = this.previous;
        const deal = !p || p.gameId !== g.gameId || p.deal !== g.deal;
        if (p && p.gameId === g.gameId && g.version <= p.version) { if (recovered) this.pause(); return []; }
        this.previous = { gameId: g.gameId, deal: g.deal, version: g.version, phase: g.phase, landlord: g.landlord };
        if (recovered) this.pause();
        if (deal) return g.phase === 'bid' ? [{ at: 0, name: 'deal' }] : [];
        if (recovered) return [];
        if (p.phase === 'bid' && g.phase !== 'bid' && g.landlord !== null) {
            return [{ at: 0, name: 'flip' }, { at: .42, name: 'landlord' }];
        }
        if (p.phase !== 'settled' && g.phase === 'settled' && g.scores[mySeat] > 0) {
            return (reduced ? [0] : [.12, .30, .48]).map(at => ({ at, name: 'score' as const }));
        }
        return [];
    }

    countdown({ game: g, mySeat }: TableView, seconds: number) {
        const mine = g.phase === 'double' ? g.doubles?.[mySeat] === null : g.turn === mySeat;
        if (!mine || g.phase === 'settled') { this.timerLast = undefined; return false; }
        const key = [g.gameId, g.deal, g.phase, g.turn, g.deadline].join(':');
        if (key !== this.timerKey) {
            this.timerKey = key;
            this.timerLast = undefined;
            this.timerWarned = false;
        }
        const before = this.timerLast;
        this.timerLast = seconds;
        if (!this.timerWarned && before !== undefined && before > 5 && seconds > 0 && seconds <= 5) {
            this.timerWarned = true;
            return true;
        }
        return false;
    }

    pause() { this.timerLast = undefined; }
    clear() { this.previous = undefined; this.timerKey = ''; this.timerWarned = false; this.pause(); }
}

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
    if (alert) list.push({ at: 0, name: 'alert' });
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
