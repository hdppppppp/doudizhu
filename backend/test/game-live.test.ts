import { deepStrictEqual, equal, ok, throws } from 'node:assert/strict';
import { test } from 'node:test';
import { HttpException } from '@nestjs/common';
import { act, advance, newGame } from '../src/game';
import { change, human, project, type Room } from '../src/rooms/room';

const host = { id: 'host', username: '小林' };
const friend = { id: 'friend', username: '阿南' };

// Near-finish fixtures with explicit physical cards. Use the actual room
// projection and command paths, without a network connection or wall clock.
function table(hands: string[][], twoHumans: boolean): Room {
  const game = newGame([false, false, false], 0);
  const bot = () => ({ userId: null, username: null, ready: true });
  const room: Room = {
    id: 'table', code: '012345', game,
    seats: [human(host), twoHumans ? human(friend) : bot(), bot()],
  };
  game.turn = 0;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 1);
  game.computers = [false, !twoHumans, true];
  game.kitty = ['9C', '10C', 'AC'];
  game.hands = hands;
  return room;
}

function poll(room: Room, user: typeof host, now: number) {
  advance(room.game!, now);
  const snapshot = project(room, user, now).game;
  ok(snapshot && 'hand' in snapshot);
  return snapshot;
}

// Mirror the mobile table: hints select IDs, and the submitted list is
// reconstructed in the player's visible hand order on confirmation.
function command(snapshot: ReturnType<typeof poll>) {
  const { gameId, version, hand, hint } = snapshot;
  const selection = new Set(hint.map(id => hand.indexOf(id)));
  const cards = hand.filter((_, index) => selection.has(index));
  equal(cards.length, hint.length);
  if (!cards.length) ok(snapshot.target, 'a fresh lead must have a playable hint');
  return { gameId, version, cards };
}

function stale(room: Room, user: typeof host, request: ReturnType<typeof command>, now: number) {
  const before = structuredClone(room);
  throws(() => change(room, user, request.cards.length ? 'play' : 'pass', request, now),
    (error: unknown) => error instanceof HttpException &&
      (error.getResponse() as { error: string }).error === 'STALE_GAME');
  deepStrictEqual(room, before);
}

test('a hinted pair, a forced pass and a bot pass restore the lead without duplicate actions', () => {
  const room = table([['AS', '7S', '7C'], ['5H', '5D'], ['8C', '6S']], true);
  const pair = command(poll(room, host, 2));
  deepStrictEqual(pair.cards, ['7S', '7C']);
  deepStrictEqual(poll(room, friend, 2).hint, []);
  change(room, host, 'play', pair, 3);
  stale(room, host, pair, 3);
  const reply = command(poll(room, friend, 4));
  deepStrictEqual(reply.cards, []);
  change(room, friend, 'pass', reply, 5);
  stale(room, friend, reply, 5);
  equal(poll(room, host, 1004).turn, 2);
  const lead = poll(room, host, 1005);
  equal(lead.target, null);
  equal(lead.turn, 0);
  deepStrictEqual(lead.hint, ['AS']);
  stale(room, host, pair, 1005);
  const finish = command(lead);
  change(room, host, 'play', finish, 1006);
  stale(room, host, finish, 1006);
  const result = poll(room, friend, 1100);
  equal(result.spring, 'spring');
  deepStrictEqual(result.scores, [4, -2, -2]);
  deepStrictEqual(result.hint, []);
});

test('an old confirmation stays stale when a timeout and two bot passes return the same turn', () => {
  const room = table([['AS', '6D', '3C'], ['3D'], ['3H']], false);
  const start = poll(room, host, 20000);
  const delayed = { ...command(start), cards: ['AS'] };
  const later = poll(room, host, 25000);
  equal(later.turn, start.turn);
  equal(later.version, start.version + 3);
  deepStrictEqual(later.events.slice(-3).map(event => [event.action, event.auto, event.at]), [
    ['play', true, 20001], ['pass', true, 23001], ['pass', true, 24001],
  ]);
  deepStrictEqual(later.hand, ['AS', '6D']);
  equal(later.deadline, 44001);
  stale(room, host, delayed, 25001);
  change(room, host, 'play', { ...delayed, version: later.version }, 25002);
  deepStrictEqual(poll(room, host, 25003).hand, ['6D']);
});

test('a bot finishing for the farmers settles once and both human snapshots agree', () => {
  const room = table([['KH', '3H'], ['5H', '4H'], ['大R', '小B']], true);
  change(room, host, 'play', command(poll(room, host, 2)), 3);
  const follow = command(poll(room, friend, 4));
  deepStrictEqual(follow.cards, ['4H']);
  change(room, friend, 'play', follow, 5);
  const waiting = poll(room, host, 3004);
  equal(waiting.phase, 'play');
  const result = poll(room, friend, 3005);
  equal(result.version, waiting.version + 1);
  equal(result.winner, 2);
  equal(result.bombs, 1);
  equal(result.spring, 'reverse');
  deepStrictEqual(result.scores, [-8, 4, 4]);
  stale(room, friend, follow, 3006);
  const recovered = poll(room, host, 86400000);
  equal(recovered.version, result.version);
  deepStrictEqual(recovered.scores, result.scores);
  deepStrictEqual(recovered.events, result.events);
  deepStrictEqual(result.hand, ['5H']);
  deepStrictEqual(recovered.hand, ['KH']);
});

test('bot replies leave time for a bomb or rocket, with low-card and human timers taking priority', () => {
  for (const cards of [['8S', '8H', '8C', '8D'], ['大R', '小B']]) {
    for (const [remaining, humanNext, wait] of [
      [3, false, 1700], [2, false, 3000], [1, false, 3000], [3, true, 20000],
    ] as const) {
      const rest = ['AS', '6H', '4C'].slice(0, remaining);
      const room = table([[...cards, ...rest], ['3H'], ['7C']], humanNext);
      const { gameId, version } = poll(room, host, 2);
      change(room, host, 'play', { gameId, version, cards }, 3);
      const waiting = poll(room, host, 3 + wait - 1);
      equal(waiting.turn, 1);
      equal(waiting.deadline, 3 + wait);
      equal(waiting.version, version + 1);
      const reply = poll(room, host, 3 + wait);
      equal(reply.turn, 2);
      equal(reply.events.at(-1)?.action, 'pass');
      equal(reply.events.at(-1)?.at, 3 + wait);
      equal(reply.deadline, 3 + wait + 1000);
    }
  }
});

test('bot reply timers depend on the preceding spoken combination', () => {
  const triple = ['8S', '8H', '8C'];
  const plane = [...triple, '9S', '9H', '9D'];
  const timings: [string[], number][] = [
    [['10H'], 1150],
    [['8S', '8H'], 1000],
    [triple, 1350],
    [[...triple, '5S'], 1350],
    [[...triple, '5S', '5D'], 1350],
    [['3S', '4S', '5S', '6S', '7S'], 1000],
    [['3S', '3D', '4S', '4D', '5S', '5D'], 1000],
    [plane, 1000],
    [[...plane, '5S', '6S'], 1350],
    [[...plane, '5S', '5D', '6S', '6D'], 1350],
    [[...triple, '8D', '5S', '6S'], 1000],
    [[...triple, '8D', '5S', '5D', '6S', '6D'], 1350],
  ];
  for (const [cards, wait] of timings) {
    const room = table([['AS', 'KS', 'QC', ...cards], ['3H'], ['7C']], false);
    const { gameId, version } = poll(room, host, 2);
    change(room, host, 'play', { gameId, version, cards }, 3);
    equal(poll(room, host, 4).deadline, 3 + wait, cards.join(' '));
  }
});
