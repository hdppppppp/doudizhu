import { deck, sorted } from './cards';
import { bidName, factorName, liveTip, player } from './Live';
import type { LiveEvent, OnlineGame, Play, TableView } from './Live';
import { names } from './Practice';
import { dealDuration } from './Motion';

type RecordSummary = {
    gameId: string, mySeat: number, mode: 'quick' | 'friends' | 'offline', roomCode?: string,
    players: TableView['seats'], scores: number[], winner: number | null, spring: OnlineGame['spring'],
    economy?: { tierId: string, name: string, baseCoins: number, multiplier: number, reason: string,
        delta: number, balanceAfter: number, economyVersion?: number, openingBalances?: number[], deltas?: number[] },
};
type Deal = { deal: number, at: number, hands: string[][], kitty: string[] };
type Decision = LiveEvent | { action: 'takeover', seat: number, at: number };
type Step = { deal: number, phase: OnlineGame['phase'], landlord: number | null, multiplier: number, event: Decision };
export type Archive = { record: RecordSummary, replay: { version: number, deals: Deal[], steps: Step[] } };
type Frame = { table: TableView, event?: Decision, at: number, redealt: boolean };

function valid(ok: unknown): asserts ok {
    if (!ok) throw new Error('INVALID_REPLAY');
}
const seat = (i: number) => Number.isInteger(i) && i >= 0 && i < 3;
const order = (e: Decision) => e.action === 'bid' || e.action === 'play' || e.action === 'pass';

// Fold the archive, never re-deal or call the bots. Each frame owns the arrays it
// changes so a seek cannot affect another frame (including before a redeal).
function frames({ record, replay }: Archive): Frame[] {
    const { deals, steps } = replay;
    valid(replay.version === 1 && deals.length >= 1 && deals.length <= 3 && steps.length <= 256);
    valid(seat(record.mySeat) && record.players.length === 3 && record.scores.length === 3);
    valid(['quick', 'friends', 'offline'].includes(record.mode));
    let seats = record.players;
    let events: LiveEvent[] = [];
    let target: Play | null = null;
    let landlord: number | null = null;
    let hands: string[][] = [], kitty: string[] = [];
    let bids: (number | null)[] = [], doubles: (number | null)[] = [];
    let deal = 0, highBid = 0, bombs = 0;
    const result: Frame[] = [];
    for (let i = 0; i <= steps.length; i++) {
        const step = i ? steps[i - 1] : undefined;
        const event = step?.event;
        const phase = step?.phase ?? 'bid';
        const number = step?.deal ?? 1;
        const redealt = number !== deal;
        if (redealt) {
            valid(number === deal + 1 && phase === 'bid');
            const source = deals[deal++];
            valid(source.deal === deal && source.hands.length === 3 && source.hands.every(h => h.length === 17));
            const all = new Set([...source.hands[0], ...source.hands[1], ...source.hands[2], ...source.kitty]);
            valid(source.kitty.length === 3 && deck.every(card => all.has(card)));
            hands = source.hands.map(h => sorted(h));
            kitty = source.kitty;
            bids = [null, null, null];
            doubles = [null, null, null];
            target = null;
            highBid = 0;
        }
        if (event) {
            const who = event.seat;
            valid(seat(who) && Number.isFinite(event.at));
            if (event.action === 'takeover') {
                seats = seats.map((s, index) => index === who ? { computer: true, username: null } : s);
            } else {
                events = [...events, event];
                if (event.action === 'bid' && !redealt) {
                    bids = bids.slice();
                    if (bids[who] === null) bids[who] = event.bid!;
                    highBid = Math.max(highBid, event.bid!);
                } else if (event.action === 'double') {
                    doubles = doubles.slice();
                    doubles[who] = event.factor!;
                } else if (event.action === 'play') {
                    valid(event.type && names[event.type] && event.cards?.length);
                    const played = new Set(event.cards);
                    const left = hands[who].filter(card => !played.has(card));
                    valid(hands[who].length === left.length + event.cards.length && left.length === event.remaining);
                    hands = hands.slice();
                    hands[who] = left;
                    target = { seat: who, cards: event.cards, type: event.type };
                    if (event.type === 'bomb' || event.type === 'rocket') bombs++;
                } else if (event.action === 'pass' && target?.seat === (who + 1) % 3) target = null;
            }
        }
        if (landlord === null && step && step.landlord !== null) {
            valid(seat(step.landlord));
            landlord = step.landlord;
            highBid ||= 1;
            hands = hands.slice();
            hands[landlord] = sorted([...hands[landlord], ...kitty]);
        }
        valid(landlord === (step?.landlord ?? null));
        const settled = phase === 'settled';
        const at = event?.at ?? deals[0].at;
        // Reveals, recorder use and takeovers do not consume the turn.
        let turn = -1;
        if (phase === 'bid' || phase === 'play') {
            for (let j = i; j < steps.length; j++) if (order(steps[j].event)) { turn = steps[j].event.seat; break; }
        }
        const game: OnlineGame = {
            gameId: record.gameId, rulesVersion: 3, version: i + 1, phase, deal, turn, landlord, highBid, bids, doubles,
            hand: hands[record.mySeat], counts: hands.map(h => h.length), kitty: landlord === null ? [] : kitty,
            revealed: hands.map((_, s) => s !== record.mySeat), revealedHands: hands, target, events, hint: [],
            multiplier: step?.multiplier ?? 1, bombs, serverTime: at, deadline: at,
            winner: settled ? record.winner : null, spring: settled ? record.spring : null,
            scores: settled ? record.scores : [0, 0, 0],
        };
        const table: TableView = { game, mySeat: record.mySeat, seats, code: record.roomCode || '', quick: record.mode === 'quick' };
        const coins = record.economy;
        const legacyCap = coins?.economyVersion === 2 ? undefined : 64;
        if (coins) table.economy = {
            economyVersion: coins.economyVersion ?? 1, tierId: coins.tierId, name: coins.name, baseCoins: coins.baseCoins,
            multiplierCap: legacyCap, openingBalances: coins.openingBalances,
            effectiveMultiplier: settled ? coins.multiplier : Math.min(game.multiplier, legacyCap ?? game.multiplier),
            reservedAmount: 0, lockedAmount: 0,
            settlement: settled ? { settlementId: record.gameId, reason: coins.reason, delta: coins.delta,
                deltas: coins.deltas, balanceAfter: coins.balanceAfter } : undefined,
        };
        result.push({ table, event, at, redealt });
    }
    valid(deal === deals.length && (result[result.length - 1].table.game.phase === 'settled' || record.economy?.reason === 'forfeit'));
    return result;
}

export class Replay {
    private readonly frames: Frame[];
    private readonly record: RecordSummary;
    private elapsed = 0;
    index = 0;
    speed = 1;
    playing = true;

    constructor(archive: Archive) {
        this.record = archive.record;
        this.frames = frames(archive);
    }

    get current() { return this.frames[this.index]; }
    get last() { return this.frames.length - 1; }
    get local() { return this.record.mode === 'offline'; }

    seek(index: number) {
        this.playing = false;
        this.elapsed = 0;
        this.index = Math.min(this.last, Math.max(0, Math.trunc(index)));
    }

    // Keep the recorded rhythm while compressing idle time. Let the final
    // animation land before reporting the end, even for a zero-move forfeit.
    tick(dt: number) {
        if (!this.playing) return false;
        this.elapsed += dt;
        const here = this.current, next = this.frames[this.index + 1];
        const min = here.redealt ? dealDuration(17) + .24 : .9;
        const delay = next ? Math.max(min, Math.min(2.6, (next.at - here.at) / 1000)) : 1.6;
        if (this.elapsed < delay) return false;
        this.elapsed -= delay;
        if (next) this.index++;
        else this.playing = false;
        return true;
    }

    get caption() {
        const { table, event, redealt } = this.current;
        if (this.index === this.last && this.record.economy?.reason === 'forfeit') return '认输离桌 · 回放结束';
        if (!event) return '发牌';
        if (redealt) return '全员不叫 · 重新发牌';
        if (table.game.phase === 'settled') return liveTip(table);
        const who = player(table, event.seat);
        switch (event.action) {
            case 'takeover': return '电脑接管座位';
            case 'bid': return who + '  ' + bidName(event.bid!, event.rob);
            case 'double': return who + '  ' + factorName[event.factor!];
            case 'reveal': return who + '  明牌 ×' + event.factor;
            case 'pass': return who + '  不出';
            case 'play': return who + '  ' + names[event.type!];
            case 'use-prop': return '';
        }
    }
}
