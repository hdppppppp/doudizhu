import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, newGame } from '../src/game';
import { change, human, newRoom, project, type Room } from '../src/rooms/room';

test('a restored private table stays private across bidding, rematch and leave', () => {
  const me = { id: 'owner', username: 'owner' };
  const other = { id: 'guest', username: 'guest' };
  const room: Room = JSON.parse(JSON.stringify(newRoom('private', '012345', me, true, 0)));
  assert.deepEqual(room.seats.map(s => s.userId), [me.id, null, null]);
  assert.equal(project(room, me, 0).quick, true);
  assert.throws(() => project(room, other, 0));
  assert.throws(() => change(room, other, 'join', undefined, 0));
  const now = 10_000_000;
  change(room, me, 'join', undefined, now);
  const result = project(room, me, now).game;
  assert.ok(result && 'gameId' in result && result.phase === 'settled');
  change(room, me, 'next', { gameId: result.gameId, version: result.version }, now);
  assert.equal(room.game?.quick, true);
  assert.notEqual(room.game?.gameId, result.gameId);
  assert.equal(room.game?.multiplier, 1);
  assert.throws(() => project(room, other, now));
  change(room, me, 'leave', undefined, now);
  assert.deepEqual(room.seats, []);
  assert.equal(room.game, null);
});

test('retrying a join after the table started catches up an overdue turn exactly once', () => {
  const users = ['owner', 'guest', 'friend'].map(username => ({ id: username, username }));
  const game = newGame([false, false, false], 0);
  const room: Room = { id: 'table', code: '000123', seats: users.map(human), game };
  const hand = [...game.hands[1]];
  const now = game.deadline + 1;
  for (let retry = 0; retry < 2; retry++) {
    change(room, users[1], 'join', undefined, now);
    const result = project(room, users[1], now);
    assert.equal(result.mySeat, 1);
    assert.ok(result.game && 'hand' in result.game);
    assert.deepEqual(result.game.hand, hand);
    assert.ok(result.game.deadline > result.game.serverTime);
    assert.equal(result.game.events.length, 1);
    assert.equal(result.game.events[0].auto, true);
  }
});

function finishedRoom() {
  const host = { id: 'a', username: 'host' };
  const guest = { id: 'b', username: 'guest' };
  const game = newGame([false, false, false], 0);
  game.turn = 0;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 1);
  game.computers[1] = true;
  game.hands = [['3H'], ['4D'], ['5C']];
  act(game, 0, 'play', { cards: ['3H'] }, 2);
  const bot = { userId: null, username: null, ready: true };
  const room: Room = { id: 'table', code: '000124', seats: [human(host), bot, human(guest)], game };
  return { room, host, guest, resultId: { gameId: game.gameId, version: game.version } };
}

test('a departing winner preserves the original seats and result for the newly promoted host', () => {
  const { room, host, guest, resultId } = finishedRoom();
  change(room, host, 'leave', undefined, 3);
  assert.equal(room.seats[0].userId, guest.id);
  assert.equal(project(room, host, 4).game, null);
  const result = project(room, guest, 4);
  assert.equal(result.mySeat, 2);
  assert.equal(result.seats[0].username, host.username);
  assert.ok(result.game && 'hand' in result.game);
  assert.equal(result.game.phase, 'settled');
  assert.deepEqual(result.game.hand, ['5C']);
  assert.equal('hands' in result.game, false);
  assert.deepEqual(result.game.scores, [4, -2, -2]);
  change(room, guest, 'next', resultId, 5);
  const lobby = project(room, guest, 6);
  assert.equal(lobby.mySeat, 0);
  assert.equal(lobby.game, null);
  assert.equal(lobby.seats.length, 2);
});

test('a pending result blocks a new deal even when all ready flags are set, and leaving clears it', () => {
  const { room, host, guest, resultId } = finishedRoom();
  change(room, guest, 'next', resultId, 3);
  change(room, guest, 'ready', undefined, 4);
  assert.ok(room.seats.every(seat => seat.ready));
  assert.equal(project(room, guest, 5).canStart, false);
  assert.deepEqual(project(room, guest, 5).seats.map(s => s.settling), [true, false, false]);
  assert.equal(project(room, host, 6).game?.phase, 'settled');
  change(room, host, 'leave', undefined, 7);
  change(room, guest, 'add-bot', undefined, 8);
  assert.equal(project(room, guest, 9).canStart, true);
  assert.ok(project(room, guest, 9).seats.every(s => !s.settling));
  change(room, guest, 'start', undefined, 10);
  assert.equal(project(room, guest, 11).game?.phase, 'bid');
});
