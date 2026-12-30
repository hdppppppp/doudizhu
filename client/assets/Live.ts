import type { Combo } from './Practice';

export type LiveAction = 'bid' | 'double' | 'play' | 'pass' | 'use-prop' | 'reveal' | 'next' | 'leave';
type Action = LiveAction | 'refresh' | 'enter' | 'snapshot' | 'connection';
export type Play = { seat: number, cards: string[], type: Combo };
export type LiveEvent = {
    version: number, deal: number, seat: number, action: 'bid' | 'double' | 'play' | 'pass' | 'use-prop' | 'reveal',
    remaining: number, auto: boolean, at: number, bid?: number, rob?: boolean, factor?: number, type?: Combo, cards?: string[],
    prop?: 'recorder' | 'superDouble',
};
export type OnlineGame = {
    gameId: string, rulesVersion?: number, version: number, turn: number, phase: 'bid' | 'double' | 'play' | 'settled',
    landlord: number | null, highBid: number, bids: (number | null)[], kitty: string[],
    finalRob?: boolean,
    doubles?: (number | null)[],
    hand: string[], hint: string[], counts: number[], target: Play | null, deal: number,
    remainingHands?: string[][],
    canReveal?: boolean, revealFactor?: 0 | 2 | 3, revealed?: boolean[], revealedHands?: (string[] | null)[],
    serverTime: number, deadline: number, bombs?: number, multiplier: number, winner: number | null,
    spring: 'spring' | 'reverse' | null, scores: number[], events: LiveEvent[],
    props?: { recorder: number, superDouble: number, recorderActive: boolean, recorderSource?: 'day' | 'round' | 'none' },
    recorder?: number[],
};
export type TableView = {
    code: string, quick?: boolean, mySeat: number, seats: { computer: boolean, username: string | null }[],
    game: OnlineGame,
    economy?: { economyVersion: number, tierId: string, name: string, baseCoins: number, entryMinimum?: number, multiplierCap?: number,
        reservedAmount: number, lockedAmount: number, effectiveMultiplier: number, openingBalances?: number[],
        settlement?: { settlementId: string, reason: string, delta: number, deltas?: number[], balanceAfter: number } },
    wallet?: { balance: number, reserved: number, available: number, version: number },
};
export type Reply = { action: Action, table?: TableView, error?: string, done?: boolean, resync?: boolean };

export function tableMusic({ game, mySeat }: TableView): 'table' | 'urgent' | 'win' | 'lose' {
    if (game.phase === 'settled') return game.scores[mySeat] > 0 ? 'win' : 'lose';
    return game.phase === 'play' && game.counts.some(count => count > 0 && count <= 2) ? 'urgent' : 'table';
}

export function settlementHands({ game, mySeat }: TableView): { seat: number, cards: string[] }[] {
    if (game.phase !== 'settled' || game.remainingHands?.length !== 3) return [];
    return [(mySeat + 2) % 3, (mySeat + 1) % 3].map(seat => ({ seat, cards: [...game.remainingHands![seat]] }));
}

export function revealedHands({ game, mySeat }: TableView, replay = false): { seat: number, side: number, cards: string[] }[] {
    if (game.phase === 'settled' && !replay) return [];
    return [(mySeat + 2) % 3, (mySeat + 1) % 3].flatMap((seat, side) => {
        const cards = game.revealedHands?.[seat];
        return game.revealed?.[seat] && cards ? [{ seat, side, cards: [...cards] }] : [];
    });
}

export const factors = [1, 2, 4];
export const factorName: Record<number, string> = { 1: '不加倍', 2: '加倍', 4: '超级加倍' };

export function usesCallAndRob(game: OnlineGame) {
    return game.rulesVersion === 2 || game.rulesVersion === 3;
}

export function myTurn({ game, mySeat }: TableView) {
    return game.phase === 'double' ? game.doubles?.[mySeat] === null : game.turn === mySeat;
}

export function bidName(bid: number, rob?: boolean) {
    if (rob === undefined) return bid ? bid + ' 分' : '不叫';
    return rob ? bid ? '抢地主' : '不抢' : bid ? '叫地主' : '不叫';
}

export function decisionVoice(event: LiveEvent): `vo_${string}` | null {
    if (event.action === 'double') return `vo_double_${event.factor}`;
    if (event.action !== 'bid') return null;
    if (event.rob === undefined) return `vo_bid${event.bid}`;
    return event.rob ? event.bid ? 'vo_rob' : 'vo_no_rob' : event.bid ? 'vo_call' : 'vo_no_call';
}

// Public history survives missed turns and reconnects. Match the whole card
// ID so playing a different suit of the same rank leaves the kitty untouched.
export function playedKitty(g: OnlineGame): string[] {
    if (g.phase === 'bid' || g.landlord === null) return [];
    return g.kitty.filter(id => g.events.some(event => event.deal === g.deal &&
        event.seat === g.landlord && event.action === 'play' && event.cards?.includes(id)));
}

export function player(table: TableView, seat: number) {
    if (seat === table.mySeat) return '我';
    const profile = table.seats[seat];
    if (profile.computer) return seat === (table.mySeat + 1) % 3 ? '白团' : '阿橘';
    const name = Array.from(profile.username || '好友');
    return name.length > 7 ? name.slice(0, 6).join('') + '…' : name.join('');
}

export function liveTip(table: TableView, displayedScore?: number) {
    const g = table.game;
    if (g.phase === 'settled') {
        const coins = table.economy?.settlement;
        const delta = displayedScore ?? coins?.delta;
        if (coins) return (g.winner === g.landlord ? '地主胜' : '农民胜') + '  ·  金豆 ' +
            (coins.delta > 0 ? '+' : '') + delta;
        const score = displayedScore ?? g.scores[table.mySeat];
        const spring = g.spring === 'spring' ? '  ·  春天' : g.spring === 'reverse' ? '  ·  反春' : '';
        return (g.winner === g.landlord ? '地主胜' : '农民胜') + spring + '  ·  本局 ' +
            (g.scores[table.mySeat] > 0 ? '+' : '') + score + ' 分';
    }
    if (g.phase === 'double') {
        return myTurn(table) ? '请选择倍数' : '等待选择';
    }
    if (g.phase === 'bid' && usesCallAndRob(g)) {
        if (g.finalRob) return myTurn(table) ? '最后一次抢地主' : '等待抢地主';
        const action = g.highBid ? '抢地主' : '叫地主';
        return myTurn(table) ? '轮到你' + action : '等待' + player(table, g.turn) + action;
    }
    if (g.turn !== table.mySeat) return g.phase === 'bid' ? '等待叫分' : '等待出牌';
    if (g.phase === 'bid') return g.highBid ? '当前最高 ' + g.highBid + ' 分' : '请选择叫分';
    return g.target && !g.hint.length ? '要不起' : '请出牌';
}

export function liveError(code: string) {
    const messages: Record<string, string> = {
        INVALID_BID: '请选择当前可用的叫牌选项', INVALID_COMBO: '这组牌不成牌型，请重选',
        INVALID_DOUBLE: '请选择不加倍、加倍或超级加倍', ALREADY_DOUBLED: '你已经选过倍数，正在同步',
        NOT_YOUR_TURN: '还没轮到你，正在同步', STALE_GAME: '牌局已更新，正在同步',
        CANNOT_BEAT: '请出同牌型更大的牌，或用炸弹', CANNOT_PASS: '轮到你领出，不能不出',
        CARDS_NOT_OWNED: '手牌有变化，正在同步', INVALID_CARDS: '请重新选牌',
        TURN_EXPIRED: '本轮超时，正在同步', GAME_OVER: '这局已结束，正在同步',
        INVALID_PROP: '请选择当前可用的道具', PROP_EMPTY: '本局该道具的次数已用完',
        PROP_ALREADY_USED: '记牌器已启用，本局无需再次使用',
        PROP_UNAVAILABLE: '这局暂不支持道具，请在新对局中使用',
        REVEAL_UNAVAILABLE: '这局暂不支持明牌，请在新对局中使用',
        ALREADY_REVEALED: '你已经明牌，本局无需再次使用',
        REVEAL_CLOSED: '明牌选择已锁定',
        NETWORK_ERROR: '连接中断，正在自动重连…',
        INTERNAL_ERROR: '服务暂时不可用，正在自动重连…',
        DATABASE_UNAVAILABLE: '服务暂时不可用，正在自动重连…',
        TOO_MANY_REQUESTS: '操作过于频繁，稍后自动同步…',
        INSUFFICIENT_BEANS: '金豆不足，可回大厅领取补给或选择休闲场',
        CLIENT_UPDATE_REQUIRED: '本局需要更新客户端，请返回大厅',
        GAME_IN_PROGRESS: '本局还未结束，可暂离后继续',
    };
    return messages[code] ?? '操作未完成，正在同步牌桌';
}

// Update the clock on every reply, but apply a move only once. Reconnecting
// into an existing trick restores the cards without replaying old voice clips.
export class LiveSession {
    private readonly push: boolean;
    constructor(push = false) { this.push = push; }
    table?: TableView;
    sending = false;
    refreshing = false;
    offline = false;
    nextRefresh = 0;
    private due = 0;
    private draining = false;
    private retryDelay = 1300;

    // Network work can finish while the Cocos thread is suspended. Drain those
    // replies without animating them or starting a clock from an old serverTime.
    resume() {
        if (!this.table) return false;
        this.draining = this.refreshing || this.sending;
        if (!this.draining && !this.offline && this.table.game.phase === 'settled') return false;
        this.offline = true;
        this.nextRefresh = 0;
        return true;
    }

    finishRequest(reply: Reply, now: number) {
        if (reply.action === 'refresh') this.refreshing = false;
        else if (reply.action !== 'snapshot' && reply.action !== 'connection') this.sending = false;
        if (reply.done || reply.error && ['LOGIN_REQUIRED', 'ROOM_NOT_FOUND', 'NOT_SEATED', 'NO_GAME'].includes(reply.error)) {
            return 'done';
        }
        if (this.draining) {
            this.draining = this.refreshing || this.sending;
            return 'ignore';
        }
        if (reply.resync) this.offline = true;
        if (reply.error) {
            // Only retry the snapshot. Never replay a bid, play or leave on an
            // ambiguous network failure, even if the user is still on turn.
            const retryLater = reply.action === 'refresh' ||
                ['NETWORK_ERROR', 'DATABASE_UNAVAILABLE', 'INTERNAL_ERROR', 'TOO_MANY_REQUESTS'].includes(reply.error);
            // A rejected turn invalidates both its selected cards and the
            // target used for swipe assistance. Request a snapshot immediately.
            this.offline = this.offline || retryLater ||
                ['STALE_GAME', 'TURN_EXPIRED', 'NOT_YOUR_TURN', 'CARDS_NOT_OWNED', 'GAME_OVER', 'ALREADY_DOUBLED',
                    'GAME_IN_PROGRESS', 'PROP_EMPTY', 'PROP_ALREADY_USED', 'ALREADY_REVEALED', 'REVEAL_CLOSED'].includes(reply.error);
            this.nextRefresh = now + (retryLater ? this.retryDelay : 0);
            if (retryLater) this.retryDelay = Math.min(8000, this.retryDelay * 2);
        }
        return 'apply';
    }

    canInteract(temporaryLeave = false) {
        return !this.sending && (!this.offline || temporaryLeave);
    }

    swipeTarget(): readonly string[] | null {
        if (!this.table || !this.canInteract()) return null;
        const { game, mySeat } = this.table;
        if (game.phase !== 'play' || game.turn !== mySeat || (game.rulesVersion !== 1 && !usesCallAndRob(game))) return null;
        const target = game.target;
        return target && (target.type === 'straight' || target.type === 'pairs') ? target.cards : null;
    }

    accept(table: TableView, now: number) {
        const g = table.game;
        const prev = this.table?.game;
        const newGame = !prev || g.gameId !== prev.gameId;
        if (!newGame && g.version < prev.version) return null;
        this.due = now + Math.max(0, g.deadline - g.serverTime);
        this.nextRefresh = now + (this.push ? 30_000 : g.turn === table.mySeat ? 900 : 350);
        const recovered = this.offline;
        this.offline = false;
        this.retryDelay = 1300;
        this.table = table;
        if (!newGame && prev.version === g.version) return recovered ? { recovered } : null;
        const deal = newGame || prev.deal !== g.deal;
        const last = g.events[g.events.length - 1];
        const event = !deal && !recovered && last && last.version === g.version &&
            prev.version + 1 === g.version && last.deal === g.deal && g.serverTime - last.at < 1800 ? last : null;
        return { deal, event, recovered, previous: prev };
    }

    seconds(now: number) { return Math.max(0, Math.ceil((this.due - now) / 1000)); }

    shouldRefresh(now: number) {
        return !!this.table && !this.refreshing && !this.sending && now >= this.nextRefresh &&
            (this.table.game.phase !== 'settled' || this.offline);
    }

    command(action: LiveAction, data: { bid?: number, factor?: number, cards?: string[], prop?: 'recorder' } = {}) {
        if (!this.table || !this.canInteract()) return null;
        const g = this.table.game;
        if (g.phase !== 'settled' && (action === 'next' || (action === 'leave' && this.table.economy))) return null;
        if (action === 'reveal') {
            if (!g.canReveal || g.revealed?.[this.table.mySeat]) return null;
        } else if (action === 'use-prop') {
            if (g.phase === 'settled' || data.prop !== 'recorder' || !g.props ||
                g.props.recorderActive || g.props.recorder < 1) return null;
        } else if (action !== 'next' && action !== 'leave') {
            if (!myTurn(this.table) || (action === 'bid') !== (g.phase === 'bid') ||
                (action === 'double') !== (g.phase === 'double')) return null;
            if (action === 'double' && !factors.includes(data.factor!)) return null;
            if (action === 'double' && data.factor === 4 && g.props && g.props.superDouble < 1) return null;
            if (action === 'bid' && data.bid !== 0 && (usesCallAndRob(g) ? data.bid !== 1 :
                !Number.isInteger(data.bid) || !(data.bid! > g.highBid && data.bid! <= 3))) return null;
            if (action === 'pass' && !g.target) return null;
            if (action === 'play' && !data.cards?.length) return null;
        }
        this.sending = true;
        return JSON.stringify({ gameId: g.gameId, version: g.version, ...data });
    }
}
