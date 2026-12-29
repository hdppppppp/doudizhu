import { deepStrictEqual, equal, notDeepStrictEqual, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, GameError, hint, newGame, takeOver, view, type GameState } from '../src/game';
import { deck, sorted } from '../src/game/cards';

function start(): GameState {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 1);
  equal(game.landlord, 0);
  equal(game.turn, 0);
  return game;
}

function rejected(game: GameState, code: string, attempt: () => void) {
  const before = structuredClone(game);
  throws(attempt, (error: unknown) => error instanceof GameError && error.code === code);
  deepStrictEqual(game, before);
}

test('R01/N05 the kitty stays hidden through the last chance, then goes to the last robber on decline', () => {
  const game = newGame([false, false, false], 0);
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
  act(game, 0, 'bid', { bid: 1 }, 1);
  act(game, 1, 'bid', { bid: 1 }, 2);
  deepStrictEqual(view(game, 2, 2).kitty, []);
  act(game, 2, 'bid', { bid: 0 }, 3);
  equal(game.turn, 0);
  equal(game.multiplier, 2);
  for (const seat of [0, 1, 2]) {
    const pending = view(game, seat, 3);
    equal(pending.phase, 'bid');
    equal(pending.finalRob, true);
    equal(pending.landlord, null);
    deepStrictEqual(pending.counts, [17, 17, 17]);
    deepStrictEqual(pending.kitty, []);
  }
  act(game, 0, 'bid', { bid: 0 }, 4);
  const viewer = view(game, 1, 5);
  deepStrictEqual(viewer.counts, [17, 20, 17]);
  deepStrictEqual(viewer.kitty, game.kitty);
  ok(game.kitty.every(c => game.hands[1].includes(c)));
  equal(viewer.phase, 'double');
  equal(viewer.landlord, 1);
  equal(viewer.turn, -1);
  equal(viewer.deadline, 10004);
  equal(viewer.highBid, 1);
  equal(viewer.version, 5);
  equal(viewer.multiplier, 2);
  equal(viewer.finalRob, false);
  deepStrictEqual(viewer.events.map(e => e.rob), [false, true, true, true]);
  deepStrictEqual(viewer.doubles, [null, null, null]);
  equal('doubling' in viewer, false);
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
  equal(game.phase, 'double');
  equal(game.landlord, opener);
  equal(game.highBid, 1);
  equal(game.hands[opener].length, 20);
});

test('remaining hands are revealed to every seated player only after either side settles', () => {
  const bid = newGame([false, false, false], 0);
  for (let seat = 0; seat < 3; seat++) equal('remainingHands' in view(bid, seat, 1), false);
  act(bid, bid.turn, 'bid', { bid: 1 }, 1);
  while (bid.phase === 'bid') act(bid, bid.turn, 'bid', { bid: 0 }, 1);
  for (let seat = 0; seat < 3; seat++) equal('remainingHands' in view(bid, seat, 1), false);
  for (const winner of [0, 1]) {
    const game = start();
    game.hands = [['3H'], ['4D', '4C'], ['5S']];
    game.turn = winner;
    for (let seat = 0; seat < 3; seat++) equal('remainingHands' in view(game, seat, 1), false);
    act(game, winner, 'play', { cards: [...game.hands[winner]] }, 2);
    equal(game.phase, 'settled');
    for (let seat = 0; seat < 3; seat++) {
      const result = view(game, seat, 3);
      deepStrictEqual(result.remainingHands, game.hands);
      deepStrictEqual(result.remainingHands?.map(hand => hand.length), result.counts);
      deepStrictEqual(view(JSON.parse(JSON.stringify(game)), seat, 4).remainingHands, game.hands);
      result.remainingHands![2].pop();
      deepStrictEqual(game.hands[2], ['5S']);
    }
  }
});

test('invalid bids, out-of-turn actions and expired turns preserve all state', () => {
  const game = newGame([false, false, false], 0);
  const seat = game.turn;
  for (const bid of [NaN, 0.5, -1, 2, 3, 4, undefined]) {
    rejected(game, 'INVALID_BID', () => act(game, seat, 'bid', { bid }, 20));
  }
  rejected(game, 'NOT_YOUR_TURN', () => act(game, (seat + 1) % 3, 'bid', { bid: 1 }, 20));
  rejected(game, 'INVALID_ACTION', () => act(game, seat, 'pass', {}, 20));
  rejected(game, 'TURN_EXPIRED', () => act(game, seat, 'bid', { bid: 2 }, 10000));
  act(game, seat, 'bid', { bid: 0 }, 30);
  act(game, game.turn, 'bid', { bid: 1 }, 40);
  act(game, game.turn, 'bid', { bid: 1 }, 50);
  equal(game.turn, (seat + 1) % 3);
  equal(game.landlord, null);
  deepStrictEqual(game.events.map(e => e.rob), [false, false, true]);
  rejected(game, 'INVALID_BID', () => act(game, game.turn, 'bid', { bid: 2 }, 51));
  rejected(game, 'NOT_YOUR_TURN', () => act(game, seat, 'bid', { bid: 1 }, 52));
  rejected(game, 'INVALID_ACTION', () => act(game, game.turn, 'double', { factor: 4 }, 53));
  act(game, game.turn, 'bid', { bid: 1 }, 54);
  equal(game.landlord, (seat + 1) % 3);
  equal(game.multiplier, 4);
});

test('every opener and first-round pattern gives only the first caller one final chance when challenged', () => {
  for (const opener of [0, 1, 2]) {
    for (let mask = 1; mask < 8; ++mask) {
      const game = newGame([false, false, false], 0);
      game.turn = opener;
      const yes: number[] = [];
      for (let i = 0; i < 3; ++i) {
        const seat = (opener + i) % 3;
        equal(game.turn, seat);
        const bid = (mask >> i) & 1;
        if (bid) yes.push(seat);
        act(game, seat, 'bid', { bid }, i + 1);
        equal(game.multiplier, 2 ** Math.max(0, yes.length - 1));
      }
      if (yes.length === 1) {
        equal(game.phase, 'double');
        equal(game.landlord, yes[0]);
        equal(game.multiplier, 1);
        continue;
      }
      equal(game.phase, 'bid');
      equal(game.turn, yes[0]);
      equal(game.deadline, 10003);
      for (const decision of ['accept', 'decline', 'timeout']) {
        const saved: GameState = JSON.parse(JSON.stringify(game));
        const winner = decision === 'accept' ? yes[0] : yes[yes.length - 1];
        if (decision === 'timeout') advance(saved, saved.deadline);
        else act(saved, yes[0], 'bid', { bid: Number(decision === 'accept') }, 4);
        equal(saved.phase, 'double');
        equal(saved.landlord, winner);
        equal(saved.multiplier, game.multiplier * (decision === 'accept' ? 2 : 1));
        equal(saved.events.length, 4);
        equal(saved.events[3].seat, yes[0]);
        equal(saved.events[3].rob, true);
        equal(saved.events[3].auto, decision === 'timeout');
        deepStrictEqual(saved.bids, game.bids);
        deepStrictEqual(sorted(saved.hands.flat()), sorted(deck));
        equal(saved.hands[winner].length, 20);
        rejected(saved, 'INVALID_ACTION', () => act(saved, yes[0], 'bid', { bid: 1 }, saved.deadline - 1));
      }
    }
  }
});

test('a bot taking over the first caller can win the last rob exactly once', () => {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  const fixed = [...deck].reverse();
  game.hands = [0, 17, 34].map(start => fixed.slice(start, start + 17));
  game.kitty = fixed.slice(51);
  for (const bid of [1, 1, 1]) act(game, game.turn, 'bid', { bid }, 1);
  equal(game.multiplier, 4);
  takeOver(game, 0, 50);
  equal(game.deadline, 1050);
  advance(game, 1050);
  advance(game, 1050);
  equal(game.phase, 'double');
  equal(game.landlord, 0);
  equal(game.multiplier, 8);
  equal(game.events.length, 4);
  equal(game.events[3].auto, true);
});

test('earlier all-pass deals do not contribute a caller or a multiplier', () => {
  const game = newGame([false, false, false], 0);
  for (let i = 0; i < 6; ++i) act(game, game.turn, 'bid', { bid: 0 }, 1);
  equal(game.deal, 3);
  const first = (game.turn + 1) % 3;
  for (const bid of [0, 1, 1]) act(game, game.turn, 'bid', { bid }, 2);
  equal(game.turn, first);
  equal(game.multiplier, 2);
  act(game, first, 'bid', { bid: 1 }, 3);
  equal(game.landlord, first);
  equal(game.multiplier, 4);
});

test('each player chooses once in any order, and robs, all choices, bombs and spring multiply together', () => {
  for (const x of [1, 2, 4]) for (const y of [1, 2, 4]) for (const z of [1, 2, 4]) {
    const game = newGame([false, false, false], 0);
    game.turn = 0;
    for (const bid of [1, 1, 1, 1]) act(game, game.turn, 'bid', { bid }, 1);
    rejected(game, 'INVALID_ACTION', () => act(game, 0, 'play', { cards: [game.kitty[0]] }, 2));
    for (const factor of [0, -1, 1.5, 3, 8, NaN, undefined]) {
      rejected(game, 'INVALID_DOUBLE', () => act(game, 1, 'double', { factor }, 2));
    }
    act(game, 2, 'double', { factor: z }, 3);
    rejected(game, 'ALREADY_DOUBLED', () => act(game, 2, 'double', { factor: 4 }, 4));
    act(game, 0, 'double', { factor: x }, 5);
    equal(game.phase, 'double');
    equal(game.deadline, 10001);
    deepStrictEqual(hint(game, 0), []);
    const restored: GameState = JSON.parse(JSON.stringify(game));
    act(restored, 1, 'double', { factor: y }, 6);
    equal(restored.phase, 'play');
    equal(restored.turn, 0);
    equal(restored.deadline, 20006);
    deepStrictEqual(restored.doubles, [x, y, z]);
    const product = 8 * x * y * z;
    equal(restored.multiplier, product);
    restored.hands = [['大R', '小B'], ['3C'], ['4D']];
    act(restored, 0, 'play', { cards: restored.hands[0] }, 7);
    equal(restored.multiplier, 4 * product);
    deepStrictEqual(restored.scores, [8 * product, -4 * product, -4 * product]);
  }
});

test('pending doubles survive takeover, fixed deadlines and repeated catch-up', () => {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  act(game, 0, 'double', { factor: 4 }, 200);
  takeOver(game, 0, 250);
  takeOver(game, 1, 500);
  equal(view(game, 2, 500).deadline, 10001);
  equal(game.deadline, 1700);
  advance(game, 1700);
  equal(game.doubles[0], 4);
  ok(game.doubles[1]);
  rejected(game, 'TURN_EXPIRED', () => act(game, 2, 'double', { factor: 4 }, 10001));
  advance(game, 10001);
  advance(game, 10001);
  equal(game.phase, 'play');
  equal(game.doubles[2], 1);
  equal(game.multiplier, 4 * game.doubles[1]);
  equal(game.events.filter(e => e.action === 'double').length, 3);
});

test('a persisted v2 auction finishes in one lap without adding retroactive multipliers', () => {
  const game = newGame([false, false, false], 0);
  game.rulesVersion = 2;
  const first = game.turn;
  for (const bid of [1, 1, 1]) act(game, game.turn, 'bid', { bid }, 1);
  equal(game.phase, 'double');
  equal(game.landlord, (first + 2) % 3);
  equal(game.multiplier, 1);
  equal(game.events.length, 3);
});

test('a persisted v1 auction still finishes with its old score and without a doubling stage', () => {
  const game = newGame([false, false, false], 0);
  game.rulesVersion = 1;
  const first = game.turn;
  act(game, first, 'bid', { bid: 2 }, 1);
  rejected(game, 'INVALID_BID', () => act(game, game.turn, 'bid', { bid: 2 }, 2));
  act(game, game.turn, 'bid', { bid: 3 }, 3);
  equal(game.phase, 'play');
  equal(game.landlord, (first + 1) % 3);
  equal(game.highBid, 3);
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
  deepStrictEqual(game.scores, [8, -4, -4]);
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
  deepStrictEqual(reverse.scores, [-8, 4, 4]);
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
  deepStrictEqual(restored.scores, [2, -1, -1]);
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
  deepStrictEqual(restored.doubles, [1, 1, 1]);
  equal(restored.events.length, 9 + 3 + 19 * 3 + 1);
  equal(restored.events.at(-1)?.at, 100 + 10 * 10000 + 58 * 20000);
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
