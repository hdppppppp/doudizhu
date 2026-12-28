import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, hint, newGame, view, type GameState } from '../src/game';
import { deck, sorted } from '../src/game/cards';

// Reproducible fixtures live in tests only. Replace the initial shuffle and
// opener, keeping the public game API and the live source of randomness separate.
function setFixture(game: GameState, seed: number) {
  const shuffled = [...deck];
  let state = seed;
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const index = Math.floor(state / 2 ** 32 * (i + 1));
    [shuffled[i], shuffled[index]] = [shuffled[index], shuffled[i]];
  }
  game.hands = [0, 17, 34].map(start => sorted(shuffled.slice(start, start + 17)));
  game.kitty = shuffled.slice(51);
  game.turn = seed % 3;
}

function simulation(seed: number) {
  const game = newGame([true, true, true], 0);
  setFixture(game, seed);
  while (game.phase === 'bid') {
    const previous = game.deal;
    advance(game, game.deadline);
    if (game.deal !== previous) {
      ok(game.deal <= 3);
      setFixture(game, seed + 10000 * previous);
    }
  }
  const initial = game.hands.map(hand => new Set(hand));
  advance(game, 86400000);
  equal(game.phase, 'settled');
  ok(game.landlord !== null && game.winner !== null);
  const won = game.winner === game.landlord;
  equal(game.scores.reduce((a, b) => a + b), 0);
  const product = game.doubles.reduce<number>((total, value) => {
    ok(value === 1 || value === 2 || value === 4);
    return total * value;
  }, 1);
  const bids = game.events.filter(e => e.deal === game.deal && e.action === 'bid');
  const robs = bids.filter(e => e.rob && e.bid === 1);
  const first = bids.find(e => e.bid === 1);
  if (robs.length) {
    equal(bids.length, 4);
    equal(bids[3].seat, first?.seat);
    equal(game.landlord, robs.at(-1)?.seat);
  } else {
    equal(bids.length, 3);
    equal(game.landlord, first?.seat ?? bids[0].seat);
  }
  equal(game.multiplier, product * 2 ** (robs.length + game.bombs + Number(!!game.spring)));
  equal(game.scores[game.landlord], (won ? 2 : -2) * game.multiplier);
  equal(game.hands[game.winner].length, 0);
  equal(game.version, game.events.length + 1);
  for (const event of game.events) {
    if (event.action !== 'play') continue;
    ok(event.cards?.length);
    for (const card of event.cards) ok(initial[event.seat].delete(card));
    equal(initial[event.seat].size, event.remaining);
  }
  game.hands.forEach((hand, seat) => deepStrictEqual(new Set(hand), initial[seat]));
}

const samples = Number(process.env.GAME_SIMULATIONS ?? 100);
test(`complete ${samples} seeded bot games without duplicated cards or unbalanced scores`, () => {
  ok(Number.isSafeInteger(samples) && samples > 0);
  for (let seed = 1; seed <= samples; seed++) {
    try {
      simulation(seed);
    } catch (cause) {
      throw new Error(`Simulation failed at seed ${seed}`, { cause });
    }
  }
});

test('F01 one to three human players can finish a game using only their snapshots and hints', () => {
  for (const computers of [[false, true, true], [false, false, true], [false, false, false]]) {
    const game = newGame(computers, 0);
    let now = 0;
    while (game.phase !== 'settled') {
      ok(game.version < 170);
      if (game.phase === 'double') {
        const human = game.doubles.findIndex((value, seat) => value === null && !computers[seat]);
        if (human === -1) advance(game, now = game.deadline);
        else act(game, human, 'double', { factor: 2 }, ++now);
        continue;
      }
      const seat = game.turn;
      if (computers[seat]) {
        now = game.deadline;
        advance(game, now);
      } else {
        const snapshot = view(game, seat, ++now);
        if (snapshot.phase === 'bid') {
          act(game, seat, 'bid', { bid: 1 }, now);
        } else {
          const cards = hint(game, seat);
          ok(cards.every(c => snapshot.hand.includes(c)));
          act(game, seat, cards.length ? 'play' : 'pass', { cards }, now);
        }
      }
    }
    ok(game.winner !== null && game.scores[game.winner] > 0);
    equal(game.scores.reduce((a, b) => a + b), 0);
  }
});
