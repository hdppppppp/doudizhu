// The Android and Cocos clients use these same physical card IDs.
const ranks = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const deck: readonly string[] = [
  ...ranks.flatMap(rank => ['S', 'H', 'C', 'D'].map(suit => rank + suit)), '小B', '大R',
];
const indices = new Map(deck.map((card, i) => [card, i]));
export const ace = 11;
export const smallJoker = 13;
export const bigJoker = 14;

export type Combo =
  | 'single' | 'pair' | 'triple' | 'tripleSingle' | 'triplePair'
  | 'straight' | 'pairs' | 'plane' | 'planeSingles' | 'planePairs'
  | 'fourSingles' | 'fourPairs' | 'bomb' | 'rocket';

export interface Pattern {
  type: Combo;
  rank: number; // 3 = 0, 2 = 12, 小 = 13, 大 = 14. Runs use their highest main rank.
  length: number;
}

export function rankOf(card: string): number {
  const index = indices.get(card);
  if (index === undefined) return -1;
  return index === 53 ? bigJoker : Math.floor(index / 4);
}

export function sorted(cards: readonly string[]): string[] {
  return [...cards].sort((a, b) => rankOf(b) - rankOf(a) || indices.get(a)! - indices.get(b)!);
}

export function identify(cards: readonly string[], target?: Pattern | null): Pattern | null {
  const length = cards.length;
  if (!length || length > 20 || new Set(cards).size !== length) return null;
  const counts = Array<number>(15).fill(0);
  for (const card of cards) {
    const rank = rankOf(card);
    if (rank < 0) return null;
    counts[rank]++;
  }
  const pattern = (type: Combo, rank: number): Pattern => ({ type, rank, length });
  const first = counts.findIndex(Boolean);
  const distinct = counts.filter(Boolean);
  const groups = distinct.length;
  const jokers = counts[smallJoker] && counts[bigJoker];
  if (groups === 1) {
    const basic = ['single', 'pair', 'triple', 'bomb'] as const;
    return pattern(basic[length - 1], first);
  }
  if (jokers) return length === 2 ? pattern('rocket', bigJoker) : null;

  const quad = counts.indexOf(4);
  if (quad >= 0) {
    if (length === 6) return pattern('fourSingles', quad);
    if (length === 8 && distinct.filter(n => n === 2).length === 2) return pattern('fourPairs', quad);
  }
  const triple = counts.indexOf(3);
  if (groups === 2 && triple >= 0) {
    if (length === 4) return pattern('tripleSingle', triple);
    if (length === 5) return pattern('triplePair', triple);
  }
  const high = first + groups - 1;
  if (high <= ace && counts.slice(first, high + 1).every(n => n === counts[first])) {
    if (counts[first] === 1 && groups >= 5) return pattern('straight', high);
    if (counts[first] === 2 && groups >= 3) return pattern('pairs', high);
    if (counts[first] === 3) {
      // Four consecutive triples can also follow a three-triple run with single wings.
      if (length === 12 && target?.type === 'planeSingles' && target.length === length) {
        return pattern('planeSingles', high);
      }
      return pattern('plane', high);
    }
  }
  if (triple < 0) return null;
  for (const width of [4, 5]) {
    const run = length / width;
    if (!Number.isInteger(run) || run < 2) continue;
    if (width === 5 && distinct.filter(n => n === 2).length !== run) continue;
    // Exact triples prevent a fourth card of the same rank from doubling as a wing.
    for (let end = ace; end >= run - 1; end--) {
      if (counts.slice(end - run + 1, end + 1).every(n => n === 3)) {
        return pattern(width === 4 ? 'planeSingles' : 'planePairs', end);
      }
    }
  }
  return null;
}

export function beats(candidate: Pattern, target: Pattern): boolean {
  if (candidate.type === target.type) return candidate.length === target.length && candidate.rank > target.rank;
  if (target.type === 'rocket') return false;
  return candidate.type === 'rocket' || candidate.type === 'bomb';
}
