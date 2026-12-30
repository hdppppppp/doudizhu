import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, afterEach, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { DatabaseService } from '../src/database/database.service';
import type { project } from '../src/rooms/room';

type Room = ReturnType<typeof project>;
interface Credentials { username: string; password: string }
interface Player extends Credentials { id: string; token: string }

let app: INestApplication;
let url: string;
let owner: Player, friend: Player, rival: Player, observer: Player;
const users = new Set<string>();
const tables = new Set<string>();

async function start() {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
}

before(async () => {
  await start();
  [owner, friend, rival, observer] = await Promise.all(Array.from({ length: 4 }, () => signIn()));
});

afterEach(async () => {
  if (tables.size) await app.get(DatabaseService).query('DELETE FROM rooms WHERE id = ANY($1::uuid[])', [[...tables]]);
  tables.clear();
});

after(async () => {
  if (!app) return;
  try {
    if (users.size) await app.get(DatabaseService).query('DELETE FROM users WHERE id = ANY($1::uuid[])', [[...users]]);
  } finally {
    await app.close();
  }
});

async function request<T>(method: 'GET' | 'POST', path: string, player?: Player, body?: unknown): Promise<T> {
  const response = await fetch(url + '/v1/' + path, {
    method,
    headers: {
      ...(player ? { Authorization: 'Bearer ' + player.token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

async function signIn(existing?: Credentials): Promise<Player> {
  const username = existing?.username ?? 'room' + randomBytes(8).toString('hex');
  const password = existing?.password ?? randomBytes(16).toString('hex');
  const action = existing ? 'login' : 'register';
  const result = await request<{ token: string; user: { id: string } }>(
    'POST', 'auth/' + action, undefined, { username, password });
  if (!existing) users.add(result.user.id);
  return { username, password, id: result.user.id, token: result.token };
}

async function create(player?: Player) {
  const room = await request<Room>('POST', 'rooms', player);
  tables.add(room.roomId);
  return room;
}

async function quick(player?: Player) {
  const room = await request<Room>('POST', 'rooms/quick', player);
  tables.add(room.roomId);
  return room;
}

const read = (player: Player, code = 'current') => request<Room>('GET', 'rooms/' + code, player);
const act = (player: Player, room: Room, action: string, body?: unknown) =>
  request<Room>('POST', 'rooms/' + room.roomId + '/' + action, player, body);
const reject = (response: Promise<unknown>, status: number, message: string) =>
  assert.rejects(response, { status, message });

function game(room: Room) {
  assert.ok(room.game && 'hand' in room.game);
  assert.equal('hands' in room.game, false);
  return room.game;
}

async function oneWinner(first: Promise<Room>, second: Promise<Room>, error: string) {
  const outcomes = await Promise.allSettled([first, second]);
  const win = outcomes.find(item => item.status === 'fulfilled');
  const loss = outcomes.find(item => item.status === 'rejected');
  assert.ok(win && loss);
  assert.equal(loss.reason.status, 409);
  assert.equal(loss.reason.message, error);
  return win.value;
}

test('online solo requires login, creates two private bots atomically and resumes on retry and restart', async () => {
  await reject(quick(), 401, 'LOGIN_REQUIRED');
  const [first, retry] = await Promise.all([quick(owner), quick(owner)]);
  assert.equal(first.quick, true);
  assert.equal(first.roomId, retry.roomId);
  assert.equal(game(first).gameId, game(retry).gameId);
  assert.deepEqual(first.seats.map(s => s.computer), [false, true, true]);
  assert.equal(first.mySeat, 0);
  assert.equal(first.canStart, false);
  assert.equal(game(first).rulesVersion, 3);
  assert.deepEqual(game(first).counts, [17, 17, 17]);
  assert.deepEqual(game(first).kitty, []);
  await reject(read(friend, first.code), 404, 'ROOM_NOT_FOUND');
  await reject(act(friend, first, 'join'), 404, 'ROOM_NOT_FOUND');
  await reject(create(owner), 409, 'ALREADY_SEATED');
  await app.close();
  await start();
  const resumed = await quick(owner);
  assert.equal(resumed.quick, true);
  assert.equal(game(resumed).gameId, game(first).gameId);
  // Only this isolated test match is aged to exercise recovery and rematch.
  await app.get(DatabaseService).query(
    "UPDATE rooms SET game = jsonb_set(game, '{deadline}', '1'::jsonb) WHERE id = $1", [first.roomId],
  );
  const result = game(await read(owner));
  assert.equal(result.phase, 'settled');
  assert.equal(game(await quick(owner)).gameId, result.gameId);
  const ack = { gameId: result.gameId, version: result.version };
  const next = await act(owner, first, 'next', ack);
  assert.equal(next.quick, true);
  assert.equal(next.roomId, first.roomId);
  assert.notEqual(game(next).gameId, result.gameId);
  assert.equal(game(next).phase, 'bid');
  assert.equal(game(next).multiplier, 1);
  assert.equal(game(await read(owner)).gameId, game(next).gameId);
  await reject(act(owner, first, 'next', ack), 409, 'STALE_GAME');
  await act(owner, first, 'leave');
  await reject(read(owner), 404, 'ROOM_NOT_FOUND');
  const friends = await create(owner);
  assert.equal(friends.quick, false);
  await act(friend, friends, 'join');
  await reject(quick(owner), 409, 'ALREADY_SEATED');
  await reject(quick(friend), 409, 'ALREADY_SEATED');
  const retained = await read(owner);
  assert.equal(retained.roomId, friends.roomId);
  assert.equal(retained.game, null);
  assert.equal(retained.seats.length, 2);
  assert.equal((await read(friend)).mySeat, 1);
});

test('automatic recorder persists through a service restart and the next game checks account stock again', async () => {
  await request('POST','wallet/activate',owner,{});
  await request('POST','wallet/purchases',owner,{productId:'recorder-round',quantity:1,requestId:'restart-recorder'});
  let room = await quick(owner);
  const use = { gameId: game(room).gameId, version: game(room).version, prop: 'recorder' };
  assert.deepEqual(game(room).props, { recorder: 0, superDouble: 1, recorderActive: true, recorderSource: 'round' });
  const active = game(room);
  await reject(act(owner, room, 'use-prop', { ...use, version: active.version }), 409, 'PROP_ALREADY_USED');
  await app.close();
  await start();
  const restored = game(await read(owner));
  assert.deepEqual(restored.props, active.props);
  assert.deepEqual(restored.recorder, active.recorder);
  await app.get(DatabaseService).query(
    "UPDATE rooms SET game = jsonb_set(game, '{deadline}', '1'::jsonb) WHERE id = $1", [room.roomId]);
  const result = game(await read(owner));
  assert.equal(result.phase, 'settled');
  const next = game(await act(owner, room, 'next', { gameId: result.gameId, version: result.version }));
  assert.deepEqual(next.props, { recorder: 0, superDouble: 1, recorderActive: false, recorderSource: 'none' });
  assert.equal('recorder' in next, false);
});

test('room permissions, idempotent joins, lineup changes, owner transfer and stale previews', async () => {
  await reject(create(), 401, 'LOGIN_REQUIRED');
  const room = await create(owner);
  assert.match(room.code, /^\d{6}$/);
  assert.deepEqual(await create(owner), room);
  assert.equal((await read(friend, room.code)).mySeat, null);
  await reject(read(friend, 'bad'), 404, 'ROOM_NOT_FOUND');
  await reject(act(friend, room, 'ready'), 403, 'NOT_SEATED');
  await reject(act(owner, room, 'remove-bot'), 409, 'NO_BOT');
  await reject(act(owner, room, 'start'), 409, 'NOT_READY');
  await act(owner, room, 'add-bot');
  assert.equal((await act(owner, room, 'add-bot')).canStart, true);
  await act(owner, room, 'remove-bot');
  const joined = await act(friend, room, 'join');
  assert.equal(joined.mySeat, 2);
  for (const player of [friend, owner]) {
    const response = JSON.stringify(joined);
    assert.ok(![player.id, player.password, player.token, 'token'].some(value => response.includes(value)));
  }
  await reject(create(friend), 409, 'ALREADY_SEATED');
  for (const action of ['add-bot', 'remove-bot', 'start']) {
    await reject(act(friend, room, action), 403, 'OWNER_ONLY');
  }
  const ready = await act(friend, room, 'ready');
  assert.equal(ready.canStart, true);
  assert.deepEqual(await act(friend, room, 'join'), ready);
  assert.equal((await act(owner, room, 'remove-bot')).seats[1].ready, false);
  await act(friend, room, 'ready');
  assert.equal((await act(owner, room, 'add-bot')).canStart, false);
  await act(owner, room, 'leave');
  const promoted = await act(friend, room, 'add-bot');
  assert.equal(promoted.mySeat, 0);
  assert.equal(promoted.canStart, true);
  await act(friend, room, 'leave');
  await reject(read(friend, room.code), 404, 'ROOM_NOT_FOUND');
  const replacement = await create(owner);
  await app.get(DatabaseService).query('UPDATE rooms SET code = $1 WHERE id = $2', [room.code, replacement.roomId]);
  assert.equal((await read(friend, room.code)).roomId, replacement.roomId);
  await reject(act(friend, room, 'join'), 404, 'ROOM_NOT_FOUND');
});

test('adding a bot and joining concurrently compete for one final seat', async () => {
  const room = await create(owner);
  await act(friend, room, 'join');
  await oneWinner(act(owner, room, 'add-bot'), act(rival, room, 'join'), 'ROOM_FULL');
  const result = await read(owner);
  assert.equal(result.seats.length, 3);
  assert.deepEqual(result.seats.map(seat => seat.index), [0, 1, 2]);
  assert.equal(result.seats[2].username, result.seats[2].computer ? null : rival.username);
});

test('a single account joining different rooms on two devices only gets one seat', async () => {
  const a = await create(owner);
  const b = await create(rival);
  const otherDevice = await signIn(friend);
  const joined = await oneWinner(act(friend, a, 'join'), act(otherDevice, b, 'join'), 'ALREADY_SEATED');
  assert.deepEqual(await read(friend), joined);
  assert.deepEqual(await read(otherDevice), joined);
  assert.equal((await read(owner)).seats.length + (await read(rival)).seats.length, 3);
});

test('simultaneous refreshes advance an overdue turn only once and persist the result', async () => {
  const room = await create(owner);
  await act(friend, room, 'join');
  await act(rival, room, 'join');
  await act(friend, room, 'ready');
  await act(rival, room, 'ready');
  const first = game(await act(owner, room, 'start'));
  // Move the timestamp in this test's row instead of waiting for the human bid timer.
  await app.get(DatabaseService).query(
    "UPDATE rooms SET game = jsonb_set(game, '{deadline}', to_jsonb($2::bigint)) WHERE id = $1",
    [room.roomId, Date.now() - 1],
  );
  const results = await Promise.all([read(owner), read(friend), read(rival)]);
  results.push(await read(owner));
  for (const roomView of results) {
    const snapshot = game(roomView);
    assert.equal(snapshot.version, first.version + 1);
    assert.equal(snapshot.events.length, 1);
    assert.equal(snapshot.events[0].auto, true);
    assert.equal(snapshot.events[0].seat, first.turn);
    assert.equal(snapshot.events[0].bid, 0);
    assert.equal(snapshot.turn, (first.turn + 1) % 3);
  }
});

test('three human seats can reconnect, finish a full deal via hints and play again', async () => {
  const room = await create(owner);
  await act(friend, room, 'join');
  await act(rival, room, 'join');
  assert.equal((await act(friend, room, 'ready')).canStart, false);
  assert.equal((await act(rival, room, 'ready')).canStart, true);
  assert.equal((await act(friend, room, 'unready')).canStart, false);
  await act(friend, room, 'ready');
  const first = game(await act(owner, room, 'start'));
  const players = [owner, friend, rival];
  const views = await Promise.all(players.map(async player => game(await read(player))));
  for (const view of views) {
    assert.equal(view.hand.length, 17);
    assert.deepEqual(view.kitty, []);
  }
  assert.equal(new Set(views.flatMap(view => view.hand)).size, 51);
  assert.deepEqual((await read(observer, room.code)).game, { phase: 'bid' });
  await reject(act(observer, room, 'join'), 409, 'GAME_IN_PROGRESS');
  await reject(act(observer, room, 'play'), 403, 'NOT_SEATED');
  await reject(act(owner, room, 'add-bot'), 409, 'GAME_IN_PROGRESS');
  const opening = { gameId: first.gameId, version: first.version, bid: 1 };
  await reject(act(players[(first.turn + 1) % 3], room, 'bid', opening), 409, 'NOT_YOUR_TURN');
  let auction = game(await act(players[first.turn], room, 'bid', opening));
  for (const bid of [1, 1]) {
    assert.deepEqual(auction.kitty, []);
    auction = game(await act(players[auction.turn], room, 'bid', { ...opening, version: auction.version, bid }));
  }
  assert.equal(auction.phase, 'bid');
  assert.equal(auction.finalRob, true);
  assert.equal(auction.turn, first.turn);
  assert.equal(auction.multiplier, 4);
  assert.deepEqual(auction.kitty, []);
  await reject(act(players[first.turn], room, 'bid', opening), 409, 'STALE_GAME');
  const lastCall = { ...opening, version: auction.version };
  await reject(act(players[(first.turn + 1) % 3], room, 'bid', lastCall), 409, 'NOT_YOUR_TURN');
  await app.close();
  await start();
  const resumed = game(await read(players[first.turn]));
  assert.equal(resumed.finalRob, true);
  assert.equal(resumed.deadline, auction.deadline);
  assert.equal(resumed.turn, first.turn);
  assert.deepEqual(resumed.counts, [17, 17, 17]);
  auction = game(await oneWinner(act(players[first.turn], room, 'bid', lastCall),
    act(players[first.turn], room, 'bid', lastCall), 'STALE_GAME'));
  assert.equal(auction.phase, 'double');
  assert.equal(auction.landlord, first.turn);
  assert.equal(auction.multiplier, 8);
  assert.equal(auction.kitty.length, 3);
  assert.equal(auction.hand.length, 20);
  assert.deepEqual((await read(observer, room.code)).game, { phase: 'double' });
  await reject(act(players[first.turn], room, 'bid', opening), 409, 'STALE_GAME');
  const pick = { gameId: first.gameId, version: auction.version, factor: 1 };
  await reject(act(owner, room, 'double', { ...pick, version: pick.version - 1 }), 409, 'STALE_GAME');
  await reject(act(owner, room, 'double', { ...pick, factor: 3 }), 409, 'INVALID_DOUBLE');
  await act(owner, room, 'double', pick);
  await reject(act(owner, room, 'double', { ...pick, factor: 4 }), 409, 'ALREADY_DOUBLED');
  await Promise.all([act(friend, room, 'double', { ...pick, factor: 2 }),
    act(rival, room, 'double', { ...pick, factor: 4 })]);
  const lead = game(await read(players[first.turn]));
  assert.equal(lead.hand.length, 20);
  assert.equal(lead.turn, first.turn);
  assert.deepEqual(lead.doubles, [1, 2, 4]);
  assert.equal(lead.multiplier, 64);
  assert.equal(lead.version, auction.version + 3);
  await reject(act(owner, room, 'double', pick), 409, 'STALE_GAME');
  await reject(act(owner, room, 'next', { ...opening, version: lead.version }), 409, 'GAME_IN_PROGRESS');
  assert.deepEqual((await read(observer, room.code)).game, { phase: 'play' });

  const previous = game(await read(friend));
  await request('POST', 'auth/logout', friend);
  await app.close();
  await start();
  await reject(read(friend), 401, 'LOGIN_REQUIRED');
  friend = await signIn(friend);
  players[1] = friend;
  const restored = await read(friend);
  assert.equal(restored.roomId, room.roomId);
  assert.equal(restored.mySeat, 1);
  assert.deepEqual(game(restored), { ...previous, serverTime: game(restored).serverTime });

  let current = lead;
  for (let moves = 0; current.phase === 'play'; moves++) {
    assert.ok(moves < 162, 'at least one card must be played every three moves');
    const player = players[current.turn];
    const { gameId, version, hand, hint } = game(await read(player));
    assert.equal(version, current.version);
    assert.ok(hint.every(card => hand.includes(card)));
    const action = hint.length ? 'play' : 'pass';
    current = game(await act(player, room, action, { gameId, version, cards: hint }));
    assert.equal(current.version, version + 1);
    assert.equal(current.hand.length, hand.length - hint.length);
  }
  assert.equal(current.phase, 'settled');
  assert.ok(current.winner !== null);
  assert.equal(current.counts[current.winner], 0);
  assert.equal(current.scores.reduce((a, b) => a + b), 0);
  assert.ok(current.scores.every(score => score !== 0));
  assert.deepEqual(current.remainingHands?.map(hand => hand.length), current.counts);
  assert.deepEqual((await read(observer, room.code)).game, { phase: 'settled' });
  const result = { gameId: current.gameId, version: current.version };
  const next = await act(owner, room, 'next', result);
  assert.equal(next.game, null);
  assert.deepEqual(next.seats.map(seat => seat.ready), [true, false, false]);
  // The other devices may have missed the last move. Their results survive
  // the winner returning to the lobby, process restarts and stale requests.
  await app.close();
  await start();
  assert.equal((await read(owner)).game, null);
  assert.equal((await read(observer, room.code)).game, null);
  await reject(act(friend, room, 'next', { ...result, version: result.version - 1 }), 409, 'STALE_GAME');
  await reject(act(friend, room, 'ready'), 409, 'GAME_IN_PROGRESS');
  const friendResult = game(await act(friend, room, 'join'));
  assert.equal(friendResult.phase, 'settled');
  assert.deepEqual(friendResult.scores, current.scores);
  assert.deepEqual(friendResult.remainingHands, current.remainingHands);
  assert.equal(friendResult.hand.length, current.counts[1]);
  assert.equal((await act(friend, room, 'next', result)).game, null);
  assert.equal((await act(friend, room, 'ready')).canStart, false);
  const rivalResult = game(await read(rival));
  assert.equal(rivalResult.phase, 'settled');
  assert.deepEqual(rivalResult.remainingHands, current.remainingHands);
  assert.equal(rivalResult.hand.length, current.counts[2]);
  assert.equal((await act(rival, room, 'next', result)).game, null);
  await act(rival, room, 'ready');
  const second = game(await act(owner, room, 'start'));
  assert.notEqual(second.gameId, current.gameId);
  assert.equal('remainingHands' in second, false);
  assert.equal(second.version, opening.version);
  await reject(act(players[second.turn], room, 'bid', opening), 409, 'STALE_GAME');
  await act(friend, room, 'leave');
  const replaced = await read(owner);
  assert.equal(replaced.seats[1].computer, true);
  assert.equal((await read(rival)).mySeat, 2);
  await reject(read(friend), 404, 'ROOM_NOT_FOUND');
  await act(owner, room, 'leave');
  await act(rival, room, 'leave');
  await reject(read(observer, room.code), 404, 'ROOM_NOT_FOUND');
});
