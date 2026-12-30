import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, GameError, newGame, takeOver, view, type GameState } from '../src/game';
import { change, human, project, type Room } from '../src/rooms/room';

function doubling() {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  return game;
}

function startPlay(game: GameState) {
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 2);
}

function rejects(game: GameState, code: string, run: () => void) {
  const before = structuredClone(game);
  assert.throws(run, (error: unknown) => error instanceof GameError && error.code === code);
  assert.deepEqual(game, before);
}

test('hands stay private until an explicit reveal; revealing off turn preserves choices and deadlines', () => {
  const auction = newGame([false, false, false], 0);
  assert.equal(view(auction, 0, 1).canReveal, true);
  assert.equal(view(auction, 0, 1).revealFactor, 3);
  assert.deepEqual(view(auction, 0, 1).revealedHands, [null, null, null]);
  const game = doubling();
  const { turn, deadline, version, doubling: choices } = structuredClone(game);
  act(game, 1, 'reveal', {}, 3);
  assert.equal(game.version, version + 1);
  assert.equal(game.multiplier, 2);
  assert.deepEqual([game.turn, game.deadline, game.doubling, game.doubles],
    [turn, deadline, choices, [null, null, null]]);
  assert.deepEqual(game.events.at(-1), { version: game.version, deal: game.deal, seat: 1,
    action: 'reveal', factor: 2, remaining: 17, auto: false, at: 3 });
  for (const seat of [0, 1, 2]) {
    const snapshot = view(game, seat, 4);
    assert.deepEqual(snapshot.revealed, [false, true, false]);
    assert.deepEqual(snapshot.revealedHands, [null, game.hands[1], null]);
    assert.equal(snapshot.canReveal, seat !== 1);
    assert.equal('hands' in snapshot, false);
    assert.equal('remainingHands' in snapshot, false);
  }
  const snapshot = view(game, 0, 4);
  snapshot.revealed![0] = true;
  snapshot.revealedHands![1]!.pop();
  assert.deepEqual(game.revealed, [false, true, false]);
  assert.equal(game.hands[1].length, 17);
  rejects(game, 'ALREADY_REVEALED', () => act(game, 1, 'reveal', {}, 4));
});

test('revealed hands update as cards leave, survive JSON restore and takeover, and reset next game', () => {
  const game = doubling();
  act(game, 0, 'reveal', {}, 2);
  startPlay(game);
  const card = game.hands[0].at(-1)!;
  act(game, 0, 'play', { cards: [card] }, 3);
  const restored: GameState = JSON.parse(JSON.stringify(game));
  takeOver(restored, 0, 4);
  for (const seat of [1, 2]) {
    const snapshot = view(restored, seat, 4);
    assert.deepEqual(snapshot.revealedHands, [game.hands[0], null, null]);
    assert.equal(snapshot.revealedHands![0]!.includes(card), false);
  }
  const next = newGame([false, false, false], 5);
  assert.deepEqual(next.revealed, [false, false, false]);
  assert.deepEqual(view(next, 0, 5).revealedHands, [null, null, null]);
});

test('every seat can reveal once, independently of doubling; factors reach final scores', () => {
  const game = doubling();
  for (const seat of [0, 1, 2]) act(game, seat, 'reveal', {}, 2);
  act(game, 0, 'double', { factor: 4 }, 3);
  for (const seat of [1, 2]) act(game, seat, 'double', { factor: 1 }, 4);
  assert.equal(game.multiplier, 32);
  assert.deepEqual(game.doubles, [4, 1, 1]);
  game.hands = [['3S'], ['4H'], ['5D']];
  act(game, 0, 'play', { cards: ['3S'] }, 5);
  assert.equal(game.spring, 'spring');
  assert.equal(game.multiplier, 64);
  assert.deepEqual(game.scores, [128, -64, -64]);
  assert.deepEqual(view(game, 1, 5).revealedHands, [[], ['4H'], ['5D']]);
  rejects(game, 'GAME_OVER', () => act(game, 1, 'reveal', {}, 6));
});

test('confirming a double locks revealing, including before the first play and after a fresh lead', () => {
  const game = doubling();
  act(game, 1, 'double', { factor: 1 }, 2);
  assert.equal(view(game, 1, 2).canReveal, false);
  rejects(game, 'REVEAL_CLOSED', () => act(game, 1, 'reveal', {}, 2));
  for (const seat of [0, 2]) act(game, seat, 'double', { factor: 1 }, 2);
  assert.equal(game.phase, 'play');
  rejects(game, 'REVEAL_CLOSED', () => act(game, 0, 'reveal', {}, 2));
  act(game, 0, 'play', { cards: [game.hands[0].at(-1)!] }, 3);
  for (const seat of [0, 1, 2]) {
    assert.equal(view(game, seat, 3).canReveal, false);
    rejects(game, 'REVEAL_CLOSED', () => act(game, seat, 'reveal', {}, 4));
  }
  act(game, 1, 'pass', {}, 5);
  act(game, 2, 'pass', {}, 6);
  assert.equal(game.target, null);
  rejects(game, 'REVEAL_CLOSED', () => act(game, 0, 'reveal', {}, 7));
});

test('early reveal gives three before a landlord call, then unconfirmed seats can choose two after the kitty', () => {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  const deadline = game.deadline;
  act(game, 0, 'reveal', { factor: 4 }, 1);
  assert.equal(game.multiplier, 3);
  assert.equal(game.events.at(-1)!.factor, 3, 'the server determines the offered factor');
  assert.equal(game.deadline, deadline);
  assert.deepEqual(view(game, 1, 1).revealedHands, [game.hands[0], null, null]);
  act(game, 0, 'bid', { bid: 1 }, 2);
  assert.equal(view(game, 1, 2).canReveal, false);
  rejects(game, 'REVEAL_CLOSED', () => act(game, 1, 'reveal', {}, 2));
  for (let i = 0; i < 2; i++) act(game, game.turn, 'bid', { bid: 0 }, 2);
  assert.equal(view(game, 1, 2).revealedHands![0]!.length, 20);
  assert.ok(game.kitty.every(card => view(game, 1, 2).revealedHands![0]!.includes(card)));
  assert.equal(view(game, 1, 2).revealFactor, 2);
  act(game, 1, 'reveal', {}, 3);
  assert.equal(game.multiplier, 6);
  rejects(game, 'ALREADY_REVEALED', () => act(game, 0, 'reveal', {}, 3));
});

test('declining an opening bid locks the early choice; all-pass redeals clear revealed cards and their factors', () => {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  act(game, 2, 'reveal', {}, 1);
  act(game, 0, 'bid', { bid: 0 }, 2);
  assert.equal(view(game, 0, 2).canReveal, false);
  assert.equal(view(game, 1, 2).revealFactor, 3);
  for (let i = 0; i < 2; i++) act(game, game.turn, 'bid', { bid: 0 }, 2);
  assert.equal(game.deal, 2);
  assert.equal(game.multiplier, 1);
  assert.deepEqual(game.revealed, [false, false, false]);
  assert.deepEqual(view(game, 0, 3).revealedHands, [null, null, null]);
  assert.equal(view(game, 2, 3).revealFactor, 3);
  act(game, 2, 'reveal', {}, 4);
  assert.equal(game.multiplier, 3);
});

test('timeouts, bot seats and legacy games cannot reveal or change the multiplier', () => {
  const game = doubling();
  rejects(game, 'TURN_EXPIRED', () => act(game, 0, 'reveal', {}, game.doubling!.due[0]));
  assert.equal(view(game, 0, game.doubling!.due[0]).canReveal, false);
  game.computers[1] = true;
  rejects(game, 'NOT_YOUR_TURN', () => act(game, 1, 'reveal', {}, 2));
  advance(game, 10001);
  assert.deepEqual(game.revealed, [false, false, false]);
  const legacy = doubling();
  delete legacy.revealed;
  rejects(legacy, 'REVEAL_UNAVAILABLE', () => act(legacy, 0, 'reveal', {}, 2));
  assert.equal(view(legacy, 0, 2).canReveal, false);
  assert.equal('revealedHands' in view(legacy, 0, 2), false);
});

test('room commands guard retries, retain simultaneous double decisions, and never expose hands to previews', () => {
  const users = ['host', 'guest', 'friend'].map(id => ({ id, username: id }));
  const game = doubling();
  const room: Room = { id: 'table', code: '012345', seats: users.map(human), game };
  const request = { gameId: game.gameId, version: game.version };
  change(room, users[1], 'reveal', request, 2);
  const before = structuredClone(room);
  assert.throws(() => change(room, users[1], 'reveal', request, 3));
  assert.deepEqual(room, before);
  for (const seat of [0, 1, 2]) change(room, users[seat], 'double', { ...request, factor: 1 }, 3);
  assert.equal(game.phase, 'play');
  assert.equal(game.multiplier, 2);
  const snapshot = project(JSON.parse(JSON.stringify(room)), users[0], 4).game;
  assert.ok(snapshot && 'revealedHands' in snapshot);
  assert.deepEqual(snapshot.revealedHands, [null, game.hands[1], null]);
  assert.deepEqual(project(room, { id: 'outsider', username: 'outsider' }, 4).game, { phase: 'play' });
});
