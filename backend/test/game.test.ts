import { deepStrictEqual, equal, notDeepStrictEqual, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, GameError, hint, newGame, takeOver, view, type GameState } from '../src/game';
import { deck, sorted } from '../src/game/cards';

function start(): GameState {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  for (const bid of [2, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  equal(game.landlord, 0);
  equal(game.turn, 0);
  return game;
}

function rejected(game: GameState, code: string, attempt: () => void) {
  const before = structuredClone(game);
  throws(attempt, (error: unknown) => error instanceof GameError && error.code === code);
  deepStrictEqual(game, before);
}

test('R01/N05 a complete deck, three private snapshots, hidden kitty and instant bid of 3', () => {
  const game = newGame([false, true, false], 0);
  deepStrictEqual(sorted([...game.hands.flat(), ...game.kitty]), sorted(deck));
  for (let seat = 0; seat < 3; seat++) {
    const snapshot = view(game, seat, 100);
    deepStrictEqual(snapshot.counts, [17, 17, 17]);
    deepStrictEqual(snapshot.hand, game.hands[seat]);
    deepStrictEqual(snapshot.kitty, []);
    equal(snapshot.serverTime, 100);
    for (const card of [...game.hands[(seat + 1) % 3], ...game.hands[(seat + 2) % 3], ...game.kitty]) {
      equal(JSON.stringify(snapshot).includes(JSON.stringify(card)), false);
    }
    snapshot.hand.pop();
    equal(game.hands[seat].length, 17);
  }
  game.turn = 0;
  act(game, 0, 'bid', { bid: 3 }, 1);
  const viewer = view(game, 1, 5);
  deepStrictEqual(viewer.counts, [20, 17, 17]);
  deepStrictEqual(viewer.kitty, game.kitty);
  ok(game.kitty.every(c => game.hands[0].includes(c)));
  equal(viewer.phase, 'play');
  equal(viewer.turn, 0);
  equal(viewer.deadline, 20001);
  equal(viewer.highBid, 3);
  equal(viewer.version, 2);
  rejected(game, 'INVALID_SEAT', () => view(game, -1, 5));
});

test('R01 all pass redeals, then the third deal has a bounded one-point fallback', () => {
  const game = newGame([false, false, false], 0);
  const original = structuredClone(game.hands);
  const pass = () => act(game, game.turn, 'bid', { bid: 0 }, 1);
  for (let i = 0; i < 3; i++) pass();
  equal(game.deal, 2);
  equal(game.phase, 'bid');
  deepStrictEqual(game.bids, [null, null, null]);
  notDeepStrictEqual(game.hands, original);
  for (let i = 0; i < 3; i++) pass();
  const opener = game.turn;
  for (let i = 0; i < 3; i++) pass();
  equal(game.deal, 3);
  equal(game.phase, 'play');
  equal(game.landlord, opener);
  equal(game.highBid, 1);
  equal(game.hands[opener].length, 20);
});

test('invalid bids, out-of-turn actions and expired turns preserve all state', () => {
  const game = newGame([false, false, false], 0);
  const seat = game.turn;
  for (const bid of [NaN, 0.5, -1, 4, undefined]) {
    rejected(game, 'INVALID_BID', () => act(game, seat, 'bid', { bid }, 20));
  }
  rejected(game, 'NOT_YOUR_TURN', () => act(game, (seat + 1) % 3, 'bid', { bid: 1 }, 20));
  rejected(game, 'INVALID_ACTION', () => act(game, seat, 'pass', {}, 20));
  rejected(game, 'TURN_EXPIRED', () => act(game, seat, 'bid', { bid: 2 }, 10000));
  act(game, seat, 'bid', { bid: 2 }, 30);
  for (const bid of [1, 2]) {
    rejected(game, 'INVALID_BID', () => act(game, game.turn, 'bid', { bid }, 40));
  }
  act(game, game.turn, 'bid', { bid: 3 }, 50);
  equal(game.landlord, (seat + 1) % 3);
});

test('R02/R03/R05 invalid plays are atomic and two passes return a fresh lead', () => {
  const game = start();
  game.hands = [sorted(['3H', '4H', '5H', '6H', '7H', '8H']), sorted(['4S', '5S', '6S', '7S', '8S', '9S']), ['2D']];
  const play = (cards: string[]) => act(game, game.turn, 'play', { cards }, 5);
  const pass = () => act(game, game.turn, 'pass', {}, 5);
  rejected(game, 'CANNOT_PASS', pass);
  rejected(game, 'INVALID_CARDS', () => play(['3H', '3H']));
  rejected(game, 'CARDS_NOT_OWNED', () => play(['2D']));
  rejected(game, 'INVALID_COMBO', () => play(['3H', '4H']));
  play(['3H', '4H', '5H', '6H', '7H']);
  equal(game.target?.type, 'straight');
  rejected(game, 'CANNOT_BEAT', () => play(game.hands[1]));
  deepStrictEqual(hint(game, 1), ['8S', '7S', '6S', '5S', '4S']);
  deepStrictEqual(hint(game, 2), []);
  pass();
  deepStrictEqual(hint(game, 2), []);
  pass();
  equal(game.turn, 0);
  equal(game.target, null);
  deepStrictEqual(hint(game, 0), ['8H']);
});

test('R06 bomb and spring, rocket and reverse spring, and final scores only once', () => {
  const game = start();
  game.hands = [['3S', '3H', '3D', '3C'], ['5D'], ['6D']];
  act(game, 0, 'play', { cards: game.hands[0] }, 2);
  equal(game.phase, 'settled');
  equal(game.spring, 'spring');
  equal(game.winner, 0);
  equal(game.multiplier, 4);
  deepStrictEqual(game.scores, [16, -8, -8]);
  rejected(game, 'GAME_OVER', () => act(game, 0, 'pass', {}, 5));
  const settled = structuredClone(game);
  advance(game, 1e9);
  deepStrictEqual(game, settled);

  const reverse = start();
  reverse.hands = [['4S', '3H'], ['大R', '小B'], ['6D']];
  act(reverse, 0, 'play', { cards: ['3H'] }, 2);
  act(reverse, 1, 'play', { cards: reverse.hands[1] }, 3);
  equal(reverse.spring, 'reverse');
  equal(reverse.winner, 1);
  equal(reverse.bombs, 1);
  deepStrictEqual(reverse.scores, [-16, 8, 8]);
});

test('ordinary scoring, public trick history, and isolated snapshots after a JSON round trip', () => {
  const game = start();
  game.hands = [['2S', '3D'], ['7H', '5C'], ['4S']];
  act(game, 0, 'play', { cards: ['3D'] }, 2);
  act(game, 1, 'play', { cards: ['5C'] }, 3);
  const restored: GameState = JSON.parse(JSON.stringify(game));
  const snapshot = view(restored, 2, 4);
  deepStrictEqual(snapshot.hand, ['4S']);
  deepStrictEqual(snapshot.counts, [1, 1, 1]);
  deepStrictEqual(snapshot.target?.cards, ['5C']);
  deepStrictEqual(snapshot.events.at(-2)?.cards, ['3D']);
  snapshot.events.at(-1)?.cards?.pop();
  snapshot.target?.cards.pop();
  snapshot.scores[0] = 500;
  deepStrictEqual(restored, game);
  act(restored, 2, 'pass', {}, 4);
  act(restored, 0, 'play', { cards: ['2S'] }, 5);
  equal(restored.spring, null);
  equal(restored.bombs, 0);
  equal(restored.multiplier, 1);
  deepStrictEqual(restored.scores, [4, -2, -2]);
});

test('N02/N03 reconnect after timeout consumes each deadline once with the legal default', () => {
  const game = start();
  const smallest = game.hands[0].at(-1);
  advance(game, 20000);
  equal(game.turn, 0);
  advance(game, 20001);
  deepStrictEqual(game.target?.cards, [smallest]);
  equal(game.turn, 1);
  equal(game.events.at(-1)?.auto, true);
  advance(game, 60001);
  equal(game.target, null);
  equal(game.turn, 0);
  equal(game.deadline, 80001);
  equal(game.events.at(-1)?.action, 'pass');
});

test('all humans offline since bidding still settle after a long interruption', () => {
  const game = newGame([false, false, false], 100);
  advance(game, 10100);
  equal(game.events[0].bid, 0);
  const restored: GameState = JSON.parse(JSON.stringify(game));
  advance(restored, 86400000);
  equal(restored.phase, 'settled');
  equal(restored.highBid, 1);
  equal(restored.spring, 'spring');
  equal(restored.events.length, 9 + 19 * 3 + 1);
  equal(restored.events.at(-1)?.at, 100 + 9 * 10000 + 58 * 20000);
  equal(restored.scores.reduce((a, b) => a + b), 0);
  equal(restored.turn, -1);
});

test('B01/B02 takeover, no private information, teammate courtesy and finishing first', () => {
  const game = start();
  game.hands = [['9D', '7D', '6D'], ['KH', '4C'], ['AS', '5C']];
  takeOver(game, 0, 2);
  equal(game.deadline, 1002);
  const other = structuredClone(game);
  other.hands[1] = ['大R', '小B'];
  advance(game, 1002);
  advance(other, 1002);
  deepStrictEqual(game.target, other.target);
  equal(game.events.at(-1)?.remaining, 2);
  takeOver(game, 1, 1002);
  equal(game.deadline, 4002);
  advance(game, 4002);
  equal(game.target?.seat, 1);
  takeOver(game, 2, 4002);
  const finish = structuredClone(game);
  finish.hands[2] = ['AS'];
  advance(game, 7002);
  equal(game.events.at(-1)?.action, 'pass');
  advance(finish, 7002);
  equal(finish.winner, 2);
});
