import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, GameError, newGame as accountGame, view, type GameState } from '../src/game';
import { deck, rankOf } from '../src/game/cards';
import { newProps, unseenCounts } from '../src/game/props';
import { change, human, project, type Room } from '../src/rooms/room';

// Retain coverage for already saved trial-era games and their manual API.
function newGame(...args: Parameters<typeof accountGame>) {
  const game = accountGame(...args);
  game.props!.forEach(props => { props.recorder = 1; });
  return game;
}

function doubling() {
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  return game;
}

function playing() {
  const game = doubling();
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 2);
  return game;
}

function rejects(game: GameState, code: string, run: () => void) {
  const before = structuredClone(game);
  assert.throws(run, (error: unknown) => error instanceof GameError && error.code === code);
  assert.deepEqual(game, before);
}

test('new games have no free recorder and private projections cannot change allowances', () => {
  const game = accountGame([false, false, false], 0);
  assert.deepEqual(game.props, [newProps(), newProps(), newProps()]);
  const snapshot = view(game, 0, 1);
  assert.deepEqual(snapshot.props, newProps());
  assert.equal('recorder' in snapshot, false);
  snapshot.props!.superDouble = 0;
  assert.equal(game.props![0].superDouble, 1);
  game.props![0].recorder = 3;
  assert.equal(game.props![1].recorder, 0);
  assert.equal(game.props![2].recorder, 0);
});

test('recorder works off turn once, preserves the turn and deadlines, and survives JSON restore', () => {
  const game = playing();
  const { turn, deadline, multiplier, target, version } = game;
  act(game, 1, 'use-prop', { prop: 'recorder' }, 3);
  assert.deepEqual([game.turn, game.deadline, game.multiplier, game.target], [turn, deadline, multiplier, target]);
  assert.equal(game.version, version + 1);
  assert.deepEqual(game.props![1], { recorder: 0, superDouble: 1, recorderActive: true });
  rejects(game, 'PROP_ALREADY_USED', () => act(game, 1, 'use-prop', { prop: 'recorder' }, 4));
  const snapshot = view(game, 1, 4);
  assert.equal(snapshot.recorder!.reduce((sum, n) => sum + n, 0), 37);
  assert.equal('recorder' in view(game, 0, 4), false);
  assert.equal('hands' in snapshot, false);
  assert.equal('remainingHands' in snapshot, false);
  const restored = view(JSON.parse(JSON.stringify(game)), 1, 5);
  assert.deepEqual(restored.recorder, snapshot.recorder);
  assert.deepEqual(restored.props, snapshot.props);
  snapshot.recorder![0] = 99;
  assert.notDeepEqual(view(game, 1, 5).recorder, snapshot.recorder);
});

test('late activation reconstructs past plays and own plays never remove the same card twice', () => {
  const game = playing();
  const card = game.hands[0].at(-1)!;
  act(game, 0, 'play', { cards: [card] }, 3);
  act(game, 0, 'use-prop', { prop: 'recorder' }, 4);
  act(game, 1, 'use-prop', { prop: 'recorder' }, 4);
  assert.equal(view(game, 0, 4).recorder!.reduce((a, b) => a + b), 34);
  assert.equal(view(game, 1, 4).recorder!.reduce((a, b) => a + b), 36);
  const before = view(game, 0, 4).recorder;
  act(game, 1, 'pass', {}, 5);
  act(game, 2, 'pass', {}, 6);
  assert.equal(game.target, null);
  assert.deepEqual(view(game, 0, 6).recorder, before);
  const next = game.hands[0].at(-1)!;
  act(game, 0, 'play', { cards: [next] }, 7);
  assert.deepEqual(view(game, 0, 7).recorder, before);
  assert.equal(view(game, 1, 7).recorder!.reduce((a, b) => a + b), 35);
});

test('recorder counts depend only on public plays and our hand, with correct jokers and stale-deal filtering', () => {
  const events = [
    { deal: 1, action: 'play', cards: ['大R', '2H'] },
    { deal: 2, action: 'play', cards: ['小B', '2S', '3S'] },
    { deal: 2, action: 'play', cards: ['3S'] },
    { deal: 2, action: 'pass', cards: ['大R'] },
  ];
  const hand = ['大R', '2H', '2S'];
  const counts = unseenCounts(hand, 2, events);
  assert.deepEqual(counts.slice(0, 3), [0, 0, 2]);
  assert.equal(counts.at(-1), 3);
  assert.equal(counts.reduce((a, b) => a + b), 49);
  const game = playing();
  act(game, 0, 'use-prop', { prop: 'recorder' }, 3);
  const before = view(game, 0, 4).recorder;
  [game.hands[1], game.hands[2]] = [game.hands[2], game.hands[1]];
  assert.deepEqual(view(game, 0, 4).recorder, before);
});

test('redealing keeps the activated recorder and allowance but counts the new deal only', () => {
  const game = newGame([false, false, false], 0);
  act(game, (game.turn + 1) % 3, 'use-prop', { prop: 'recorder' }, 1);
  const owner = game.events[0].seat;
  for (let i = 0; i < 3; i++) act(game, game.turn, 'bid', { bid: 0 }, 2);
  assert.equal(game.deal, 2);
  assert.deepEqual(game.props![owner], { recorder: 0, superDouble: 1, recorderActive: true });
  assert.deepEqual(view(game, owner, 2).recorder, unseenCounts(game.hands[owner], 2, []));
});

test('super double consumes one card on success; normal choices, invalid actions and timeouts consume none', () => {
  for (const factor of [1, 2, 4]) {
    const game = doubling();
    act(game, 1, 'double', { factor }, 2);
    assert.equal(game.props![1].superDouble, factor === 4 ? 0 : 1);
    assert.equal(game.multiplier, factor);
    rejects(game, 'ALREADY_DOUBLED', () => act(game, 1, 'double', { factor: 4 }, 3));
  }
  const empty = doubling();
  empty.props![0].superDouble = 0;
  rejects(empty, 'PROP_EMPTY', () => act(empty, 0, 'double', { factor: 4 }, 2));
  act(empty, 0, 'double', { factor: 2 }, 3);
  assert.equal(empty.props![0].superDouble, 0);
  const game = doubling();
  rejects(game, 'INVALID_DOUBLE', () => act(game, 0, 'double', { factor: 8 }, 2));
  advance(game, 10_001);
  assert.deepEqual(game.doubles, [1, 1, 1]);
  assert.ok(game.props!.every(props => props.superDouble === 1));
});

test('super double participates in final scores, with the remaining allowance restored exactly', () => {
  const game = doubling();
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: seat === 0 ? 4 : 1 }, 2);
  game.hands = [['3S'], ['4H'], ['5D']];
  act(game, 0, 'play', { cards: ['3S'] }, 3);
  assert.equal(game.multiplier, 8);
  assert.deepEqual(game.scores, [16, -8, -8]);
  rejects(game, 'GAME_OVER', () => act(game, 1, 'use-prop', { prop: 'recorder' }, 4));
  assert.equal(view(JSON.parse(JSON.stringify(game)), 0, 4).props!.superDouble, 0);
});

test('invalid, exhausted and unsupported recorder uses leave all game state intact', () => {
  const game = playing();
  rejects(game, 'INVALID_PROP', () => act(game, 0, 'use-prop', { prop: 'superDouble' }, 3));
  rejects(game, 'INVALID_PROP', () => act(game, 0, 'use-prop', {}, 3));
  game.props![0].recorder = 0;
  rejects(game, 'PROP_EMPTY', () => act(game, 0, 'use-prop', { prop: 'recorder' }, 3));
  delete game.props;
  rejects(game, 'PROP_UNAVAILABLE', () => act(game, 0, 'use-prop', { prop: 'recorder' }, 3));
  assert.equal('props' in view(game, 0, 3), false);
  const legacy = doubling();
  delete legacy.props;
  act(legacy, 0, 'double', { factor: 4 }, 3);
  assert.equal(legacy.multiplier, 4);
});

test('room commands reject stale or duplicate uses and preserve simultaneous double choices', () => {
  const users = ['host', 'guest', 'friend'].map(id => ({ id, username: id }));
  const game = doubling();
  const room: Room = { id: 'table', code: '012345', seats: users.map(human), game };
  const request = { gameId: game.gameId, version: game.version, prop: 'recorder' };
  change(room, users[1], 'use-prop', request, 3);
  const before = structuredClone(room);
  assert.throws(() => change(room, users[1], 'use-prop', request, 3));
  assert.deepEqual(room, before);
  for (const seat of [0, 1, 2]) {
    change(room, users[seat], 'double', { ...request, factor: seat === 1 ? 4 : 1 }, 4);
  }
  assert.equal(game.phase, 'play');
  const snapshot = project(room, users[1], 5).game;
  assert.ok(snapshot && 'props' in snapshot);
  assert.deepEqual(snapshot.props, { recorder: 0, superDouble: 0, recorderActive: true });
  const counts = Array<number>(15).fill(0);
  for (const card of deck) if (!game.hands[1].includes(card)) counts[14 - rankOf(card)]++;
  assert.deepEqual(snapshot.recorder, counts);
});
