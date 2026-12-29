import { group, shapes } from './bot';
import { ace, bigJoker, smallJoker, sorted, type Combo, type Pattern } from './cards';

export interface Move extends Pattern {
  ranks: number[];
  key: number;
  leavesOnePlay: boolean;
}

function enumerate(counts: number[], total: number, unit: number[]): Move[] {
  const moves: Move[] = [];
  const ranks: number[] = [];
  function add(type: Combo, rank: number) {
    let key = 0;
    for (const r of ranks) key += unit[r];
    moves.push({ type, rank, length: ranks.length, key, ranks: ranks.slice(), leavesOnePlay: false });
  }

  // Enumerate rank combinations, never suit permutations. Single wings may
  // repeat a rank. Pair wings must be distinct. Two jokers only form a rocket.
  function attach(type: Combo, low: number, high: number, left: number, pair: boolean, start: number) {
    if (!left) return add(type, high);
    for (let r = start; r <= bigJoker; r++) {
      if (r >= low && r <= high) continue;
      if (r === bigJoker && ranks[ranks.length - 1] === smallJoker) continue;
      const n = pair ? 2 : 1;
      if (counts[r] < n) continue;
      counts[r] -= n;
      ranks.push(r);
      if (pair) ranks.push(r);
      attach(type, low, high, left - n, pair, pair ? r + 1 : r);
      ranks.length -= n;
      counts[r] += n;
    }
  }

  for (const [type, copies, extras, minRun] of shapes) {
    const last = minRun === 1 ? bigJoker : ace;
    const maxRun = minRun === 1 ? 1 : Math.floor(total / (copies + extras));
    const pair = type === 'triplePair' || type === 'planePairs' || type === 'fourPairs';
    for (let low = 0; low + minRun - 1 <= last; low++) {
      ranks.length = 0;
      for (let high = low; high <= last && high < low + maxRun && counts[high] >= copies; high++) {
        for (let i = 0; i < copies; i++) ranks.push(high);
        const run = high - low + 1;
        if (run >= minRun) attach(type, low, high, extras * run, pair, 0);
      }
    }
  }
  if (counts[smallJoker] && counts[bigJoker]) {
    ranks.length = 0;
    ranks.push(smallJoker, bigJoker);
    add('rocket', bigJoker);
  }
  return moves;
}

// One low single costs roughly one turn. A high card can regain the lead,
// and a run or a well-attached triple sheds multiple cards in one turn.
const singleCost = [115, 114, 113, 112, 111, 110, 108, 105, 98, 88, 78, 63, 37, 23, 8];
const pairCost = [102, 101, 100, 99, 98, 97, 95, 90, 83, 75, 65, 48, 20];
function weight(type: Combo, rank: number): number {
  if (type === 'rocket') return 5;
  if (type === 'bomb') return 12;
  if (type === 'single') return singleCost[rank];
  if (type === 'pair') return pairCost[rank];
  return Math.max(26, 100 - 3 * rank - Math.max(0, rank - 9) * 11);
}

export function planHand(hand: readonly string[], groups = group(hand)) {
  const left = groups.map(g => g.length);
  // Mixed-radix digits 0..count encode every subset in at most 20 bits.
  // Subtracting an owned move's key removes it regardless of suit.
  let states = 1;
  const unit = left.map(count => {
    const place = states;
    states *= count + 1;
    return place;
  });
  const full = states - 1;
  const moves = enumerate(left, hand.length, unit);
  const byLow = left.map((): Move[] => []);
  const memo = new Map<number, number>();
  for (const move of moves) {
    byLow[Math.min(...move.ranks)].push(move);
    memo.set(move.key, weight(move.type, move.rank));
  }
  // At this point only single-play finishes are in the table.
  for (const move of moves) move.leavesOnePlay = memo.has(full - move.key);
  memo.set(0, 0);
  // Always cover the lowest remaining rank. This eliminates permutations
  // of the same partition. Work and memo entries are local to one decision.
  let budget = 6000;
  function cost(key: number): number {
    const known = memo.get(key);
    if (known !== undefined) return known;
    if (budget <= 0) {
      // Predictable fallback on very dense hands, including many airplanes.
      let value = 0;
      for (let r = 0; r < left.length; r++) {
        const n = left[r];
        if (n) value += weight(n === 1 ? 'single' : n === 2 ? 'pair' : n === 3 ? 'triple' : 'bomb', r);
      }
      return value;
    }
    let best = Infinity;
    let low = 0;
    while (left[low] === 0) low++;
    for (const move of byLow[low]) {
      if (--budget < 0) break;
      let i = 0;
      while (i < move.length && left[move.ranks[i]]) {
        left[move.ranks[i]]--;
        i++;
      }
      if (i === move.length) {
        best = Math.min(best, weight(move.type, move.rank) + cost(key - move.key));
      }
      while (i) left[move.ranks[--i]]++;
    }
    memo.set(key, best);
    return best;
  }
  function after(move: Move) {
    for (const r of move.ranks) left[r]--;
    const result = cost(full - move.key);
    for (const r of move.ranks) left[r]++;
    return result;
  }
  function cards(move: Move) {
    const used = groups.map(() => 0);
    return sorted(move.ranks.map(r => groups[r][used[r]++]));
  }
  return { moves, groups, cards, cost: () => cost(full), after };
}
