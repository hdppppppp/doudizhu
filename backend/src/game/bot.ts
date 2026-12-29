import { ace, beats, bigJoker, identify, rankOf, smallJoker, sorted, type Combo, type Pattern } from './cards';

export function group(hand: readonly string[]): string[][] {
  const groups = Array.from({ length: 15 }, (): string[] => []);
  for (const card of hand) groups[rankOf(card)].push(card);
  return groups;
}

export function chooseBid(hand: readonly string[], highBid: number): number {
  const groups = group(hand);
  const strength = groups[bigJoker].length * 3 + groups[smallJoker].length * 2
    + groups[ace + 1].length + groups[ace].length / 2
    + groups.filter(cards => cards.length === 4).length * 3
    + groups.filter(cards => cards.length === 3).length / 2;
  const offer = strength >= 7 ? 3 : strength >= 5 ? 2 : strength >= 3 ? 1 : 0;
  return offer > highBid ? offer : 0;
}

// Main copies per rank, optional wings per rank, and minimum number of ranks.
export const shapes: [Combo, number, number, number][] = [
  ['single', 1, 0, 1], ['pair', 2, 0, 1], ['triple', 3, 0, 1],
  ['tripleSingle', 3, 1, 1], ['triplePair', 3, 2, 1],
  ['straight', 1, 0, 5], ['pairs', 2, 0, 3], ['plane', 3, 0, 2],
  ['planeSingles', 3, 1, 2], ['planePairs', 3, 2, 2],
  ['fourSingles', 4, 2, 1], ['fourPairs', 4, 4, 1], ['bomb', 4, 0, 1],
];

// Use the cheapest legal wings for each main run. Only one card of a given
// suit-equivalent group is needed for a hint, even on a twenty-card lead.
function wings(groups: string[][], low: number, high: number, count: number, pairs: boolean): string[] {
  const choices: string[][] = [];
  for (let rank = 0; rank < groups.length; rank++) {
    if (rank >= low && rank <= high) continue;
    const cards = groups[rank];
    if (cards.length < (pairs ? 2 : 1)) continue;
    if (rank === bigJoker && groups[smallJoker].length) continue;
    choices.push(cards);
  }
  choices.sort((a, b) => a.length - b.length || rankOf(a[0]) - rankOf(b[0]));
  const result: string[] = [];
  for (const choice of choices) {
    result.push(...choice.slice(0, pairs ? 2 : count - result.length));
    if (result.length === count) break;
  }
  return result;
}

export function suggest(
  hand: readonly string[],
  target: Pattern | null,
  teammateLed = false,
  opponentHasOne = false,
): string[] {
  const finish = identify(hand, target);
  if (finish && (!target || beats(finish, target))) return sorted(hand);
  if (teammateLed || target?.type === 'rocket') return [];

  const groups = group(hand);
  const rocket = groups[smallJoker].length && groups[bigJoker].length;
  let best: string[] = [];
  let cost = Infinity;
  for (const [type, copies, attachments, minRun] of shapes) {
    if (target && type !== 'bomb' && type !== target.type) continue;
    const maxRun = minRun === 1 ? 1 : Math.floor(hand.length / (copies + attachments));
    for (let run = minRun; run <= maxRun; run++) {
      const length = run * (copies + attachments);
      if (target && type !== 'bomb' && length !== target.length) continue;
      for (let high = run - 1; high <= (run > 1 ? ace : bigJoker); high++) {
        if (groups[high].length < copies) continue;
        if (target && !beats({ type, rank: high, length }, target)) continue;
        const low = high - run + 1;
        const body = groups.slice(low, high + 1);
        if (body.some(cards => cards.length < copies)) continue;
        const count = attachments * run;
        const extras = count ? wings(groups, low, high, count, type === 'planePairs'
          || type === 'fourPairs' || type === 'triplePair') : [];
        if (extras.length !== count) continue;
        // Prefer low, complete groups and longer leads. Keep bombs and the
        // rocket intact when possible. Block a rival's final single.
        let score = high - length * 4;
        if (type === 'bomb') score += 100;
        if (type === 'single' && opponentHasOne) score += 40 - 2 * high;
        for (const cards of body) {
          if (cards.length > copies) score += cards.length === 4 ? 50 : 5;
        }
        if (extras.some(c => groups[rankOf(c)].length === 4)) score += 50;
        if (rocket && (high >= smallJoker || extras.includes('小B'))) score += 50;
        if (score < cost) {
          cost = score;
          best = [...body.flatMap(cards => cards.slice(0, copies)), ...extras];
        }
      }
    }
  }
  if (!best.length && rocket) return ['大R', '小B'];
  return sorted(best);
}
