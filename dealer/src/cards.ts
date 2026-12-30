import { randomInt } from 'node:crypto';
import { check, digest, object, seat, type RankDeal, type Seat } from './types.ts';

export const RANKS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 17, 20, 30];
const NAMES = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
export const FULL_DECK = RANKS.flatMap(rank => Array(rank >= 20 ? 1 : 4).fill(rank) as number[]);
export function shuffle<T>(input: readonly T[]): T[] {
  const output = [...input];
  for (let i = output.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [output[i], output[j]] = [output[j], output[i]];
  }
  return output;
}
export function validateDeal(value: unknown): asserts value is RankDeal {
  object(value);
  check(Array.isArray(value.hands) && value.hands.length === 3, 'INVALID_HANDS');
  check(value.hands.every(hand => Array.isArray(hand) && hand.length === 17), 'INVALID_HAND_LENGTH');
  check(Array.isArray(value.bottom) && value.bottom.length === 3, 'INVALID_BOTTOM');
  seat(value.openingSeat);
  const all = [...value.hands.flat(), ...value.bottom];
  check(all.every(rank => Number.isInteger(rank) && RANKS.includes(rank)), 'INVALID_RANK');
  const counts = new Map<number, number>();
  for (const rank of all) counts.set(rank, (counts.get(rank) ?? 0) + 1);
  check(RANKS.every(rank => counts.get(rank) === (rank >= 20 ? 1 : 4)), 'INVALID_DECK');
}
export function layoutHash(deal: RankDeal): string {
  validateDeal(deal);
  const hands = deal.hands.map(hand => [...hand].sort((a, b) => a - b));
  const bottom = [...deal.bottom].sort((a, b) => a - b);
  const canonical = [0, 1, 2].map(n => JSON.stringify({
    hands: [hands[n], hands[(n + 1) % 3], hands[(n + 2) % 3]], bottom,
  })).sort()[0];
  return digest(canonical);
}
export function randomDeal(): RankDeal {
  const cards = shuffle(FULL_DECK);
  return { hands: [cards.slice(0, 17), cards.slice(17, 34), cards.slice(34, 51)],
    bottom: cards.slice(51), openingSeat: randomInt(3) as Seat };
}
export function physicalDeal(deal: RankDeal, rotate: Seat = 0) {
  validateDeal(deal);
  const groups = new Map<number, string[]>(RANKS.map((rank, i) => [rank,
    rank === 20 ? ['小B'] : rank === 30 ? ['大R'] : shuffle(['S', 'H', 'C', 'D'].map(suit => NAMES[i] + suit)),
  ]));
  const convert = (hand: number[]) => hand.map(rank => groups.get(rank)!.pop()!);
  const hands: [string[], string[], string[]] = [[], [], []];
  for (let s = 0; s < 3; s++) hands[(s + rotate) % 3] = convert(deal.hands[s]);
  const result = { hands, kitty: convert(deal.bottom), openingSeat: ((deal.openingSeat + rotate) % 3) as Seat };
  check(new Set([...result.hands.flat(), ...result.kitty]).size === 54, 'PHYSICAL_DECK_INVALID', 500);
  return result;
}
