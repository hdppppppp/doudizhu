import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, afterEach, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { WebSocket } from 'ws';
import { createApp } from '../src/app';
import { DatabaseService } from '../src/database/database.service';
import type { project } from '../src/rooms/room';

type Room = ReturnType<typeof project>;
type Frame = { type: string; id?: string; action?: string; room?: Room | null; error?: string; seq: number };
type Player = { token: string; user: { id: string; username: string } };
let apps: INestApplication[] = [], urls: string[] = [], players: Player[] = [];
const sockets = new Set<Peer>(), rooms = new Set<string>();

async function http(app: number, path: string, player?: Player, body?: object) {
  const response = await fetch(urls[app] + '/v1/' + path, {
    method: body !== undefined ? 'POST' : 'GET',
    headers: { ...(player ? { Authorization: 'Bearer ' + player.token } : {}), 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, await response.clone().text());
  return response.json();
}

class Peer {
  readonly ws: WebSocket;
  private queue: Frame[] = [];
  private listeners = new Set<() => void>();
  private serial = 0;
  constructor(app: number, player: Player) {
    this.ws = new WebSocket(urls[app].replace('http:', 'ws:') + '/v1/live', {
      headers: { Authorization: 'Bearer ' + player.token },
    });
    this.ws.on('message', data => {
      this.queue.push(JSON.parse(data.toString()));
      for (const listener of [...this.listeners]) listener();
    });
    this.ws.on('error', () => {});
    sockets.add(this);
  }
  next(match: (frame: Frame) => boolean, ms = 4000): Promise<Frame> {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => { this.listeners.delete(check); reject(new Error('Timed out waiting for WS frame')); }, ms);
      const check = () => {
        const index = this.queue.findIndex(match);
        if (index < 0) return;
        clearTimeout(timeout); this.listeners.delete(check);
        resolve(this.queue.splice(index, 1)[0]);
      };
      this.listeners.add(check); check();
    });
  }
  async request(action: string, room?: Room, body?: object, code?: string) {
    const id = 'q' + ++this.serial;
    this.ws.send(JSON.stringify({ id, action, roomId: room?.roomId, body, code }));
    return this.next(frame => frame.id === id && frame.type === 'reply');
  }
  async room(action: string, room?: Room, body?: object, code?: string) {
    const reply = await this.request(action, room, body, code);
    assert.equal(reply.error, undefined);
    assert.ok(reply.room);
    rooms.add(reply.room.roomId);
    return reply.room;
  }
  async pushed(minRevision: number) {
    const frame = await this.next(f => f.type === 'snapshot' && !!f.room && f.room.revision >= minRevision);
    return frame.room!;
  }
}

async function connect(app: number, player: Player) {
  const peer = new Peer(app, player);
  assert.equal((await peer.next(f => f.type === 'ready')).error, undefined);
  return peer;
}

before(async () => {
  for (let i = 0; i < 2; i++) {
    const app = await createApp(); await app.listen(0, '127.0.0.1');
    apps.push(app); urls.push(await app.getUrl());
  }
  for (let i = 0; i < 4; i++) players.push(await http(0, 'auth/register', undefined, {
    username: 'ws_' + randomBytes(7).toString('hex'), password: randomBytes(16).toString('hex'),
  }) as Player);
});

afterEach(async () => {
  for (const peer of sockets) peer.ws.terminate();
  sockets.clear();
  if (rooms.size) await apps[0].get(DatabaseService).query('DELETE FROM rooms WHERE id = ANY($1::uuid[])', [[...rooms]]);
  rooms.clear();
});

after(async () => {
  if (apps[0] && players.length) await apps[0].get(DatabaseService).query('DELETE FROM users WHERE id = ANY($1::uuid[])', [players.map(p => p.user.id)]);
  await Promise.all(apps.map(app => app.close()));
});

test('WS upgrade rejects missing credentials, query tokens and foreign browser origins', async () => {
  for (const [suffix, headers, status] of [
    ['/v1/live', {}, 401],
    ['/v1/live?token=secret', { Authorization: 'Bearer ' + players[0].token }, 404],
    ['/v1/live', { Authorization: 'Bearer ' + players[0].token, Origin: 'https://foreign.example' }, 403],
  ] as const) {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(urls[0].replace('http:', 'ws:') + suffix, { headers });
      ws.once('open', () => { ws.terminate(); reject(new Error('Unauthorized upgrade')); });
      ws.once('unexpected-response', (_request, response) => {
        response.resume(); ws.terminate();
        try { assert.equal(response.statusCode, status); resolve(); } catch (error) { reject(error); }
      });
      ws.on('error', () => {});
    });
  }
});

test('two service instances push HTTP/WS room changes and isolate all three private hands', async () => {
  const [a, b, c, outsider] = await Promise.all(players.map((p, i) => connect(i % 2, p)));
  let room = await a.room('create');
  const start = Date.now();
  room = await b.room('join', room);
  const joined = await a.pushed(room.revision);
  assert.equal(joined.seats.length, 2);
  assert.ok(Date.now() - start < 1500, 'a join is pushed without the old 1800ms poll');
  room = await c.room('join', room);
  room = await b.room('ready', room);
  room = await http(1, 'rooms/' + room.roomId + '/ready', players[2], {}) as Room;
  assert.equal((await a.pushed(room.revision)).canStart, true);
  assert.equal((await outsider.request('start', room)).error, 'NOT_SEATED');
  room = await a.room('start', room);
  const views = [room, await b.pushed(room.revision), await c.pushed(room.revision)];
  const hands = views.map((v, i) => {
    assert.equal(v.mySeat, i);
    assert.ok(v.game && 'hand' in v.game);
    assert.equal('hands' in v.game, false);
    assert.equal('remainingHands' in v.game, false);
    assert.equal(v.game.hand.length, 17);
    return v.game.hand;
  });
  assert.equal(new Set(hands.flat()).size, 51);
  const preview = await outsider.room('preview', undefined, undefined, room.code);
  assert.deepEqual(Object.keys(preview.game!).sort(), ['phase']);
  const invalid = await outsider.request('play', room, { gameId: (room.game as any).gameId, version: 1, cards: ['3S'] });
  assert.equal(invalid.error, 'NOT_SEATED');
});

test('props work across service instances, survive reconnect and consume once under simultaneous choices', async () => {
  await http(0,'wallet/activate',players[1],{});
  await http(0,'wallet/purchases',players[1],{productId:'recorder-round',quantity:1,requestId:'ws-recorder'});
  const peers = await Promise.all(players.slice(0, 3).map((p, i) => connect(i % 2, p)));
  let room = await peers[0].room('create');
  for (const peer of peers.slice(1)) room = await peer.room('join', room);
  for (const peer of peers.slice(1)) room = await peer.room('ready', room);
  room = await peers[0].room('start', room);
  assert.ok(room.game && 'gameId' in room.game);
  const use = { gameId: room.game.gameId, version: room.game.version, prop: 'recorder' };
  assert.equal((await peers[1].request('use-prop', room, use)).error, 'PROP_ALREADY_USED');
  const views = await Promise.all(peers.map(peer => peer.pushed(room.revision)));
  for (const [seat, own] of views.entries()) {
    assert.ok(own.game && 'hand' in own.game);
    assert.equal('hands' in own.game, false);
    assert.equal('recorder' in own.game, seat === 1);
    assert.equal(own.game.props!.recorder, 0);
    assert.equal(own.game.props!.recorderActive, seat === 1);
  }
  const reconnected = new Peer(0, players[1]);
  const restored = (await reconnected.next(frame => frame.type === 'ready')).room;
  assert.ok(restored?.game && 'hand' in restored.game);
  assert.deepEqual(restored.game.props, { recorder: 0, superDouble: 1, recorderActive: true, recorderSource: 'round' });
  assert.equal(restored.game.recorder!.reduce((sum, n) => sum + n), 37);
  for (let i = 0; i < 3; i++) {
    assert.ok(room.game && 'gameId' in room.game);
    const game = room.game;
    room = await peers[game.turn].room('bid', room,
      { gameId: game.gameId, version: game.version, bid: game.highBid ? 0 : 1 });
  }
  assert.ok(room.game && 'gameId' in room.game && room.game.phase === 'double');
  const decision = { gameId: room.game.gameId, version: room.game.version };
  await Promise.all(peers.map((peer, seat) => peer.room('double', room, { ...decision, factor: seat === 1 ? 4 : 1 })));
  const current = await peers[1].room('refresh');
  assert.ok(current.game && 'gameId' in current.game);
  assert.equal(current.game.phase, 'play');
  assert.equal(current.game.multiplier, 4);
  assert.deepEqual(current.game.props, { recorder: 0, superDouble: 0, recorderActive: true, recorderSource: 'round' });
  assert.equal((await peers[1].request('double', current, { ...decision, factor: 4 })).error, 'STALE_GAME');
  const same = await peers[1].room('refresh');
  assert.ok(same.game && 'gameId' in same.game);
  assert.equal(same.game.props!.superDouble, 0);
  assert.equal(same.game.multiplier, 4);
});

test('HTTP and WS reveals publish only announced hands across instances and restore them on reconnect', async () => {
  const peers = await Promise.all(players.map((p, i) => connect(i % 2, p)));
  let room = await peers[0].room('create');
  for (const peer of peers.slice(1, 3)) room = await peer.room('join', room);
  for (const peer of peers.slice(1, 3)) room = await peer.room('ready', room);
  room = await peers[0].room('start', room);
  assert.ok(room.game && 'gameId' in room.game);
  room = await peers[2].room('reveal', room, { gameId: room.game.gameId, version: room.game.version });
  assert.ok(room.game && 'hand' in room.game);
  assert.equal(room.game.multiplier, 3);
  assert.equal(room.game.events.at(-1)!.factor, 3);
  for (let i = 0; i < 3; i++) {
    assert.ok(room.game && 'gameId' in room.game);
    const game = room.game;
    room = await peers[game.turn].room('bid', room,
      { gameId: game.gameId, version: game.version, bid: game.highBid ? 0 : 1 });
  }
  assert.ok(room.game && 'gameId' in room.game && room.game.phase === 'double');
  const decision = { gameId: room.game.gameId, version: room.game.version };
  room = await peers[1].room('reveal', room, decision);
  assert.ok(room.game && 'hand' in room.game);
  const guestHand = [...room.game.hand];
  const earlyHand = [...room.game.revealedHands![2]!];
  const views = await Promise.all(peers.slice(0, 3).map(peer => peer.pushed(room.revision)));
  for (const [seat, own] of views.entries()) {
    assert.ok(own.game && 'hand' in own.game);
    assert.equal(own.game.multiplier, 6);
    assert.deepEqual(own.game.revealed, [false, true, true]);
    assert.deepEqual(own.game.revealedHands, [null, guestHand, earlyHand]);
    assert.equal(own.game.canReveal, seat === 0);
  }
  const restored = (await new Peer(0, players[2]).next(frame => frame.type === 'ready')).room;
  assert.ok(restored?.game && 'hand' in restored.game);
  assert.deepEqual(restored.game.revealedHands, [null, guestHand, earlyHand]);
  const request = { gameId: restored.game.gameId, version: restored.game.version };
  room = await http(1, 'rooms/' + room.roomId + '/reveal', players[0], request) as Room;
  assert.ok(room.game && 'hand' in room.game);
  assert.equal(room.game.multiplier, 12);
  assert.deepEqual(room.game.revealedHands, [room.game.hand, guestHand, earlyHand]);
  assert.equal((await peers[0].request('reveal', room, request)).error, 'STALE_GAME');
  const preview = await peers[3].room('preview', undefined, undefined, room.code);
  assert.deepEqual(preview.game, { phase: 'double' });
  await Promise.all(peers.slice(0, 3).map(peer => peer.room('double', room, { ...decision, factor: 1 })));
  const current = await peers[0].room('refresh');
  assert.ok(current.game && 'hand' in current.game);
  assert.equal(current.game.phase, 'play');
  assert.equal(current.game.multiplier, 12);
  assert.equal(current.game.canReveal, false);
  assert.deepEqual(current.game.revealedHands, room.game.revealedHands);
});

test('server deadline advances a table and pushes the move while clients send nothing', async () => {
  const peer = await connect(0, players[0]);
  const room = await peer.room('quick');
  const db = apps[0].get(DatabaseService);
  await db.withTransaction(async client => {
    await client.query("UPDATE rooms SET game = jsonb_set(game, '{deadline}', to_jsonb($2::bigint)), revision = revision + 1 WHERE id = $1", [room.roomId, Date.now() + 150]);
    await client.query("SELECT pg_notify('rongxia_live', $1)", ['room:' + room.roomId]);
  });
  const frame = await peer.next(f => f.type === 'snapshot' && !!f.room?.game && 'version' in f.room.game && f.room.game.version > 1);
  assert.ok(frame.room!.game && 'events' in frame.room!.game);
  assert.equal(frame.room!.game.events[0].auto, true);
  assert.ok(room.game && 'turn' in room.game);
  assert.equal(frame.room!.game.events[0].seat, room.game.turn);
});

test('three WS clients complete a deal, receive the same scores and return to the waiting room', async () => {
  const peers = await Promise.all(players.slice(0, 3).map((p, i) => connect(i % 2, p)));
  let room = await peers[0].room('create');
  for (const p of peers.slice(1)) room = await p.room('join', room);
  for (const p of peers.slice(1)) room = await p.room('ready', room);
  room = await peers[0].room('start', room);
  let views = await Promise.all(peers.map(p => p.pushed(room.revision)));
  for (let steps = 0; steps < 500; steps++) {
    const game = room.game;
    assert.ok(game && 'version' in game);
    if (game.phase === 'settled') break;
    const seat = game.phase === 'double' ? game.doubles.findIndex(f => f === null) : game.turn;
    const own = views[seat].game;
    assert.ok(own && 'hand' in own);
    const action = game.phase === 'bid' ? 'bid' : game.phase === 'double' ? 'double' : own.hint.length ? 'play' : 'pass';
    room = await peers[seat].room(action, room, {
      gameId: game.gameId, version: game.version,
      ...(action === 'bid' ? { bid: 1 } : action === 'double' ? { factor: 1 } : action === 'play' ? { cards: own.hint } : {}),
    });
    views = await Promise.all(peers.map(p => p.pushed(room.revision)));
  }
  assert.ok(room.game && 'scores' in room.game && room.game.phase === 'settled');
  assert.equal(room.game.scores.reduce((a, b) => a + b, 0), 0);
  for (const view of views) {
    const game = view.game as any;
    assert.deepEqual(game.scores, room.game.scores);
    assert.deepEqual(game.remainingHands, room.game.remainingHands);
    assert.deepEqual(game.remainingHands.map((hand: string[]) => hand.length), game.counts);
    assert.deepEqual(game.remainingHands[view.mySeat!], game.hand);
  }
  const body = { gameId: room.game.gameId, version: room.game.version };
  for (const peer of peers) await peer.room('next', room, body);
  const waiting = await peers[0].room('refresh');
  assert.equal(waiting.game, null);
  assert.equal(waiting.seats.some(s => s.settling), false);
});

test('stale actions cannot execute twice; reconnect restores current snapshot; HTTP logout closes WS', async () => {
  const peers = await Promise.all(players.slice(0, 3).map((p, i) => connect(i % 2, p)));
  let room = await peers[0].room('create');
  for (const p of peers.slice(1)) room = await p.room('join', room);
  for (const p of peers.slice(1)) room = await p.room('ready', room);
  room = await peers[0].room('start', room);
  assert.ok(room.game && 'version' in room.game);
  const seat = room.game.turn;
  const peer = peers[seat];
  const body = { gameId: room.game.gameId, version: room.game.version, bid: 1 };
  room = await peer.room('bid', room, body);
  assert.equal((await peer.request('bid', room, body)).error, 'STALE_GAME');
  peer.ws.terminate();
  const fresh = new Peer(1, players[seat]);
  const ready = await fresh.next(f => f.type === 'ready');
  assert.equal(ready.room?.roomId, room.roomId);
  assert.ok(ready.room!.revision >= room.revision);
  assert.ok(ready.room!.game && 'hand' in ready.room!.game && !('hands' in ready.room!.game));
  const closed = new Promise<number>(resolve => fresh.ws.once('close', resolve));
  await http(0, 'auth/logout', players[seat], {});
  assert.equal(await closed, 4001);
});

test('malformed, binary and oversized frames cannot invoke room commands', async () => {
  const peer = await connect(0, players[3]);
  peer.ws.send('{');
  assert.equal((await peer.next(f => f.type === 'reply')).error, 'BAD_REQUEST');
  peer.ws.send(JSON.stringify({ id: 'bad', action: 'unknown' }));
  assert.equal((await peer.next(f => f.type === 'error')).error, 'BAD_REQUEST');
  const closed = new Promise<number>(resolve => peer.ws.once('close', resolve));
  peer.ws.send('x'.repeat(8193));
  assert.equal(await closed, 1009);
});
