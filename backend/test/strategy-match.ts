import { equal, ok } from 'node:assert/strict';
import { act, advance, newGame, type GameState } from '../src/game';
import { suggest } from '../src/game/bot';
import { setFixture } from './fixture';

// Same cards, same landlord, swap strategies between sides. Fix the auction
// and doubles so that the result isolates playing skill, not the stakes.
const deals = Number(process.argv[2] ?? 200);
const first = Number(process.argv[3] ?? 100001);
ok(Number.isSafeInteger(deals) && deals > 0 && Number.isSafeInteger(first) && Number.isSafeInteger(first + deals));
const current: number[] = [];
const baseline: number[] = [];

function previous(game: GameState) {
  // The 1.0.5 greedy bot used the hint picker with these two extra flags.
  const seat = game.turn;
  const partner = seat !== game.landlord && !!game.target && game.target.seat !== game.landlord;
  const alert = game.hands.some((hand, other) => other !== seat
    && (seat === game.landlord || other === game.landlord) && hand.length === 1);
  const cards = suggest(game.hands[seat], game.target, partner, alert);
  act(game, seat, cards.length ? 'play' : 'pass', { cards }, game.deadline - 1);
}

function match(seed: number, asLandlord: boolean): boolean {
  const game = newGame([false, false, false], 0);
  setFixture(game, seed);
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 2);
  game.computers = game.computers.map((_, seat) => (seat === game.landlord) === asLandlord);
  while (game.phase === 'play') {
    ok(game.version < 170);
    const modern = game.computers[game.turn];
    const start = performance.now();
    if (modern) advance(game, game.deadline);
    else previous(game);
    (modern ? current : baseline).push(performance.now() - start);
  }
  equal(game.phase, 'settled');
  equal(game.scores.reduce((sum, score) => sum + score, 0), 0);
  return (game.winner === game.landlord) === asLandlord;
}

function timing(times: number[]) {
  times.sort((a, b) => a - b);
  const ms = (q: number) => +times[Math.ceil(q * times.length) - 1].toFixed(4);
  return { turns: times.length, medianMs: ms(.5), p95Ms: ms(.95), p99Ms: ms(.99) };
}

let landlord = 0, farmers = 0, both = 0, neither = 0;
for (let seed = first; seed < first + deals; seed++) {
  const a = match(seed, true);
  const b = match(seed, false);
  if (a) landlord++;
  if (b) farmers++;
  if (a && b) both++;
  if (!a && !b) neither++;
}
const wins = landlord + farmers;
console.log(JSON.stringify({
  firstSeed: first, deals, games: 2 * deals, wins, winPercent: +(50 * wins / deals).toFixed(2),
  landlordWins: landlord, farmerWins: farmers, wonBoth: both, lostBoth: neither,
  current: timing(current), baseline: timing(baseline),
}, null, 2));
