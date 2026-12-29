import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { DatabaseService } from '../src/database/database.service';
import { RoomsService } from '../src/rooms/rooms.service';
import type { project } from '../src/rooms/room';

type Room = ReturnType<typeof project>;
type History = { records: { gameId: string; mySeat: number; scores: number[]; players: unknown[] }[];
  next: string | null; summary: { total: number; wins: number; score: number } };
type Player = { id: string; token: string; username: string; password: string };
let app: INestApplication;
let url: string;
const players: Player[] = [];
const rooms = new Set<string>();

async function start() {
  app = await createApp();
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
}
async function request<T>(path: string, player?: Player, body?: unknown): Promise<T> {
  const response = await fetch(url + '/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(player ? { Authorization: 'Bearer ' + player.token } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10_000),
  });
  const data = await response.json() as T & { error?: string };
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}
const history = (player?: Player, query = 'mode=quick') => request<History>('rooms/history?' + query, player);
const command = (room: Room, player: Player, action: string, body: unknown = {}) =>
  request<Room>('rooms/' + room.roomId + '/' + action, player, body);
const db = () => app.get(DatabaseService);
async function overdue(room: Room) {
  await db().query("UPDATE rooms SET game = jsonb_set(game, '{deadline}', '1'::jsonb) WHERE id = $1", [room.roomId]);
}
async function quick(player: Player) {
  const room = await request<Room>('rooms/quick', player, {});
  rooms.add(room.roomId);
  return room;
}

before(async () => {
  await start();
  for (let i = 0; i < 4; i++) {
    const username = 'history' + randomBytes(6).toString('hex');
    const password = randomBytes(16).toString('hex');
    const result = await request<{ user: { id: string }; token: string }>('auth/register', undefined, { username, password });
    players.push({ id: result.user.id, token: result.token, username, password });
  }
});
after(async () => {
  if (!app) return;
  try {
    await db().query('DELETE FROM rooms WHERE id = ANY($1::uuid[])', [[...rooms]]);
    await db().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [players.map(player => player.id)]);
  } finally { await app.close(); }
});

test('history is private, validates cursors and starts empty for an unfinished game', async () => {
  await assert.rejects(history(), { status: 401, message: 'LOGIN_REQUIRED' });
  for (const query of ['mode=offline', 'mode=quick&before=0', 'mode=quick&before=9223372036854775808',
    'mode=quick&before=1&before=2']) {
    await assert.rejects(history(players[0], query), { status: 400, message: 'INVALID_HISTORY_QUERY' });
  }
  const room = await quick(players[0]);
  assert.equal((await history(players[0])).summary.total, 0);
  await command(room, players[0], 'leave');
  assert.equal((await history(players[0])).records.length, 0);
});

test('read, realtime, rematch and leave archive each quick game once, survive restart and paginate', async () => {
  const me = players[0];
  let room = await quick(me);
  const ids: string[] = [];
  let sum = 0;
  let wins = 0;
  for (let i = 0; i < 7; i++) {
    await overdue(room);
    if (i % 2) {
      // join catches up all timeouts without requiring a matching version.
      room = await command(room, me, 'join');
    } else {
      await app.get(RoomsService).realtime(room.roomId);
      room = await request<Room>('rooms/current', me);
    }
    const game = room.game;
    assert.ok(game && 'hand' in game);
    assert.equal(game.phase, 'settled');
    ids.push(game.gameId);
    sum += game.scores[0];
    if (game.scores[0] > 0) wins++;
    await Promise.all([request('rooms/current', me), app.get(RoomsService).realtime(room.roomId)]);
    room = await command(room, me, 'next', { gameId: game.gameId, version: game.version });
  }
  await command(room, me, 'leave');
  await app.close();
  await start();
  const login = await request<{ token: string }>('auth/login', undefined, { username: me.username, password: me.password });
  me.token = login.token;
  const first = await history(me);
  assert.deepEqual(first.summary, { total: 7, wins, score: sum });
  assert.deepEqual(first.records.map(record => record.gameId), ids.slice(2).reverse());
  assert.ok(first.next);
  const second = await history(me, 'mode=quick&before=' + first.next);
  assert.deepEqual(second.records.map(record => record.gameId), ids.slice(0, 2).reverse());
  assert.equal(second.next, null);
  assert.deepEqual(second.summary, first.summary);
  assert.equal((await history(players[3])).records.length, 0);
  assert.equal((await history(me, 'mode=friends')).records.length, 0);
  assert.ok(!/hands|password|userId|participants|events|token/.test(JSON.stringify(first)));
});

test('a settled game discarded in a single leave command is still archived', async () => {
  const me = players[3];
  const room = await quick(me);
  await overdue(room);
  await command(room, me, 'leave');
  const result = await history(me);
  assert.equal(result.summary.total, 1);
  assert.ok(room.game && 'gameId' in room.game);
  assert.equal(result.records[0].gameId, room.game.gameId);
});

test('friend history follows original seats including a player replaced by a bot', async () => {
  const [owner, guest, friend] = players;
  let room = await request<Room>('rooms', owner, {});
  rooms.add(room.roomId);
  await command(room, guest, 'join');
  await command(room, friend, 'join');
  await command(room, guest, 'ready');
  await command(room, friend, 'ready');
  room = await command(room, owner, 'start');
  const id = room.game && 'gameId' in room.game ? room.game.gameId : null;
  await command(room, guest, 'leave');
  await overdue(room);
  const finished = await request<Room>('rooms/current', owner);
  const game = finished.game;
  assert.ok(game && 'gameId' in game && game.phase === 'settled');
  await command(finished, owner, 'leave');
  await command(finished, friend, 'leave');
  for (const [seat, player] of [owner, guest, friend].entries()) {
    const data = await history(player, 'mode=friends');
    assert.equal(data.summary.total, 1);
    assert.equal(data.records[0].gameId, id);
    assert.equal(data.records[0].mySeat, seat);
    assert.deepEqual(data.records[0].scores, game.scores);
    assert.deepEqual(data.records[0].players, [owner, guest, friend].map(p => ({ username: p.username, computer: false })));
  }
});
