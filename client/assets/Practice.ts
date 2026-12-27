// Two repeatable offline exercises. Only play into an empty trick in the sandbox.
// The endgame opens against a pair of twos. The two scripted opponents hold
// no aces, twos, jokers or bombs, and must pass on either remaining single.
export const finishingHand = ['2H', 'AC', 'KS', 'KH', 'KC', 'KD'];
export const freeHand = [
    '大R', '小B', '2H', 'AC', 'KS', 'KH', 'KC', 'KD', 'QS', 'QC',
    'JD', 'JC', 'JS', '10H', '10S', '10D', '9C', '9S', '8D', '6S',
];

export const names = {
    single: '单张', pair: '对子', triple: '三张', tripleSingle: '三带一', triplePair: '三带一对',
    straight: '顺子', pairs: '连对', plane: '飞机', planeSingles: '飞机带单', planePairs: '飞机带对',
    fourSingles: '四带二', fourPairs: '四带两对', bomb: '炸弹', rocket: '王炸',
};
export type Combo = keyof typeof names;
const ranks = ['3','4','5','6','7','8','9','10','J','Q','K','A','2','小','大'];
const order = (card: string) => ranks.indexOf(card.slice(0, -1));

export function identify(ids: readonly string[]): Combo | null {
    const n = ids.length;
    if (!n || n > 20 || new Set(ids).size !== n) return null;
    const frequency = Array<number>(15).fill(0);
    for (const id of ids) {
        if (!/^(?:([3-9]|10|[JQKA2])[SHCD]|小B|大R)$/.test(id)) return null;
        frequency[order(id)]++;
    }
    const bothJokers = frequency[13] === 1 && frequency[14] === 1;
    const distinct = frequency.filter(Boolean);
    const groups = distinct.length;
    if (n === 1) return 'single';
    if (n === 2 && bothJokers) return 'rocket';
    if (groups === 1) return n === 2 ? 'pair' : n === 3 ? 'triple' : 'bomb';
    if (distinct.includes(4)) {
        if (n === 6 && !bothJokers) return 'fourSingles';
        if (n === 8 && distinct.filter(c => c === 2).length === 2) return 'fourPairs';
    }
    if (groups === 2 && distinct.includes(3)) {
        if (n === 4) return 'tripleSingle';
        if (n === 5) return 'triplePair';
    }
    const first = frequency.findIndex(Boolean);
    if (first + groups <= 12 && frequency.slice(first, first + groups).every(c => c === distinct[0])) {
        if (groups >= 5 && distinct[0] === 1) return 'straight';
        if (groups >= 3 && distinct[0] === 2) return 'pairs';
        if (groups >= 2 && distinct[0] === 3) return 'plane';
    }
    if (n >= 8 && !bothJokers) {
        for (const width of [4, 5]) {
            const run = n / width;
            if (!Number.isInteger(run) || run < 2) continue;
            for (let i = 0; i + run <= 12; i++) {
                if (!frequency.slice(i, i + run).every(c => c === 3)) continue;
                if (width === 4) return 'planeSingles';
                if (distinct.filter(c => c === 2).length === run) return 'planePairs';
            }
        }
    }
    return null;
}

export function practicePlay(hand: readonly string[], choice: ReadonlySet<number>, endgame: boolean) {
    const group = Array.from(choice, i => hand[i]);
    const type = identify(group);
    if (!group.length) return { error: '请先选牌，也可以点提示' };
    if (endgame && hand.length === finishingHand.length && type !== 'bomb') return { error: '先用炸弹压过对 2' };
    if (!type) return { error: '这组牌不成牌型，请再试试' };
    const remaining = hand.filter((_, i) => !choice.has(i));
    return { type, remaining };
}

// Try complete groups first, then a single. This drill never promises optimal play.
export function practiceHint(hand: readonly string[], endgame: boolean) {
    if (!hand.length) return [];
    if (endgame) return hand.length === finishingHand.length ? [2, 3, 4, 5] : [hand.length - 1];
    if (hand[0] === '大R' && hand[1] === '小B') return [0, 1];
    for (const count of [6, 5, 4, 3, 2]) {
        for (let i = hand.length - count; i >= 0; i--) {
            const combo = identify(hand.slice(i, i + count));
            if (combo) return Array.from({ length: count }, (_, k) => i + k);
        }
    }
    return [hand.length - 1];
}
