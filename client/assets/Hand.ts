// Offline input drill. In a live room the server adjudicates every play.
export const cards = [
    '2S', '2H', 'AC', 'KS', 'KH', 'KC', 'KD', 'QS', 'QC', 'JD',
    '10H', '9C', '8D', '7H', '6S', '5D', '4S', '4H', '3C', '3D',
];
export const exercises = [
    { name: '接顺子', lead: ['7S', '6D', '5S', '4D', '3H'], hint: [12, 13, 14, 15, 16], tip: '试着打出更大的五张顺子' },
    { name: '接对子', lead: ['AS', 'AD'], hint: [0, 1], tip: '用更大的对子压过对 A' },
    { name: '找炸弹', lead: ['2C', '2D'], hint: [3, 4, 5, 6], tip: '想一想，什么牌能压过对 2？' },
];
// Dimensions describe the solid face of S06605. Its transparent shadow does
// not get a hit target. A wide screen can expose more of each card.
export const cardWidth = 128, cardHeight = 172;
export const gap = 55;
export const handSpacing = (width: number) =>
    Math.min(64, Math.max(gap, Math.floor((width - cardWidth - 100) / 19)));
export const handStart = (count: number, spacing = gap) => (1280 - (count - 1) * spacing - cardWidth) / 2;
export const start = handStart(cards.length);

export function cardAt(x: number, count = cards.length, spacing = gap): number {
    const last = count - 1, start = handStart(count, spacing);
    if (!count) return -1;
    if (x < start || x >= start + last * spacing + cardWidth) return -1;
    return Math.min(last, Math.floor((x - start) / spacing));
}

// Rebuild the selection from its pre-drag state, even if touch events skip cards.
export function drag(initial: ReadonlySet<number>, from: number, to: number): Set<number> {
    const next = new Set(initial);
    for (let i = Math.min(from, to); i <= Math.max(from, to); ++i) {
        if (initial.has(from)) next.delete(i);
        else next.add(i);
    }
    return next;
}

// Track card crossings, not pixel deltas. A little finger jitter inside one
// card is harmless, while deliberately sliding back always wins over assistance.
export class HandStroke {
    readonly id: number;
    readonly first: number;
    readonly before: Set<number>;
    private last: number;
    private direction = 0;
    private reversed = false;

    constructor(id: number, first: number, selected: ReadonlySet<number>) {
        this.id = id;
        this.first = this.last = first;
        this.before = new Set(selected);
    }

    to(index: number) {
        const step = Math.sign(index - this.last);
        if (step) {
            if (this.direction && this.direction !== step) this.reversed = true;
            this.direction = step;
            this.last = index;
        }
        return drag(this.before, this.first, index);
    }

    get correctionDirection() {
        return this.reversed || this.before.size > 0 ? 0 : this.direction;
    }
}

function rank(card: string): number {
    return ['3','4','5','6','7','8','9','10','J','Q','K','A','2'].indexOf(card.slice(0, -1));
}

export type Pattern = 'straight' | 'pair' | 'bomb';
type Result = { ok: true, pattern: Pattern, message: string } | { ok: false, message: string };

export function check(selected: ReadonlySet<number>, index: number): Result {
    const lead = exercises[index].lead;
    const values = Array.from(selected, i => rank(cards[i])).sort((a, b) => b - a);
    if (values.length === 4 && values.every(v => v === values[0])) {
        return { ok: true, pattern: 'bomb', message: '四张同点，炸弹压过对方' };
    }
    if (lead.length === 2 && values.length === 2 && values[0] === values[1] && values[0] > rank(lead[0])) {
        return { ok: true, pattern: 'pair', message: '对子更大，出牌成功' };
    }
    if (lead.length === 5 && values.length === 5 && values[0] > rank(lead[0])
        && values[0] < rank('2S') && values.every((v, i) => v === values[0] - i)) {
        return { ok: true, pattern: 'straight', message: '顺子更大，出牌成功' };
    }
    if (values.length === 0) return { ok: false, message: '请先选牌，也可以点提示' };
    return { ok: false, message: exercises[index].tip };
}
