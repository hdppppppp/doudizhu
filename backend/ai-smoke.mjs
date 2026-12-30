import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
if (process.env.CI !== 'true') throw new Error('CLOUD_ONLY_TEST');
const require = createRequire(import.meta.url);
const { createApp } = require('./dist/app.js');
const { DatabaseService } = require('./dist/database/database.service.js');
const { AiService } = require('./dist/ai/ai.service.js');
const { choosePlay } = require('./dist/game/strategy.js');
const app = await createApp(); await app.listen(0, '127.0.0.1');
const base = await app.getUrl(), db = app.get(DatabaseService), ai = app.get(AiService);
const users = [], rooms = [], times = []; let token, concurrentVersionCheck = false;
async function call(method, route, body, auth = token) {
  const response = await fetch(base + route, { method, headers: { 'Content-Type': 'application/json',
    ...(auth ? { Authorization: 'Bearer ' + auth } : {}) }, body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000) });
  const data = await response.json(); assert.ok(response.ok, JSON.stringify(data)); return data;
}
async function register() {
  const result = await call('POST', '/v1/auth/register', { username: 'ait' + randomBytes(6).toString('hex'),
    password: randomBytes(16).toString('hex') }, null);
  users.push(result.user.id); token = result.token; return result;
}
async function stored(room) { return (await db.query('SELECT game FROM rooms WHERE id=$1', [room.roomId])).rows[0].game; }
async function tick(room) {
  const game = room.game, payload = { gameId: game.gameId, version: game.version };
  const move = async (action, fields) => call('POST', '/v1/rooms/' + room.roomId + '/' + action, { ...payload, ...fields });
  if (game.phase === 'bid' && game.turn === 0) return move('bid', { bid: 1 });
  if (game.phase === 'double' && game.doubles[0] === null) return move('double', { factor: 1 });
  if (game.phase === 'play' && game.turn === 0) {
    const action = choosePlay(game.hand, { seat: 0, landlord: game.landlord, target: game.target,
      counts: game.counts, kitty: game.kitty, played: game.events.flatMap(e => e.cards ?? []) });
    return move(action.length ? 'play' : 'pass', { cards: action });
  }
  const state = await stored(room), now = Date.now() - 1;
  if (state.phase === 'double') {
    state.doubling.due = state.doubling.due.map((due, s) => state.computers[s] && state.doubles[s] === null ? now : due);
    state.deadline = Math.min(...state.doubling.due.filter((_, s) => state.doubles[s] === null));
  } else state.deadline = now;
  await db.query('UPDATE rooms SET game=$2 WHERE id=$1', [room.roomId, state]);
  const started = performance.now();
  if (!concurrentVersionCheck && game.phase === 'play') {
    const [a, b] = await Promise.all([call('GET', '/v1/rooms/current'), call('GET', '/v1/rooms/current')]);
    assert.equal(a.game.version, game.version + 1); assert.equal(b.game.version, a.game.version);
    concurrentVersionCheck = true; times.push(performance.now() - started); return a;
  }
  const answer = await call('GET', '/v1/rooms/current');
  if (game.phase === 'play') times.push(performance.now() - started);
  return answer;
}
try {
  assert.equal(ai.client.enabled, true); await register();
  await call('POST','/v1/wallet/activate',{});
  await call('POST','/v1/wallet/purchases',{productId:'recorder-round',quantity:1,requestId:'ai-recorder'});
  let room = await call('POST', '/v1/rooms/quick'); rooms.push(room.roomId);
  const gameId = room.game.gameId, allocated = await stored(room);
  assert.equal(allocated.ai.allocated, true); assert.equal(allocated.externalBots, true);
  assert.deepEqual(allocated.replay.deals[0].hands, allocated.hands);
  assert.deepEqual(allocated.replay.deals[0].kitty, allocated.kitty);
  assert.equal('ai' in room.game, false); assert.equal('externalBots' in room.game, false);
  assert.equal('hands' in room.game, false);
  if (room.game.canReveal) room = await call('POST', '/v1/rooms/' + room.roomId + '/reveal', { gameId, version: room.game.version });
  assert.equal(room.game.props.recorderActive,true);
  for (let i = 0; room.game.phase !== 'settled' && i < 300; i++) room = await tick(room);
  assert.equal(room.game.phase, 'settled');
  const final = await stored(room);
  assert.ok(final.ai.modelActions > 0); assert.equal(final.ai.fallbacks, 0); assert.equal(final.ai.degraded, false);
  const archive = await call('GET', '/v1/rooms/history/' + gameId + '/replay');
  assert.deepEqual(archive.replay, final.replay);
  assert.ok(archive.replay.steps.some(step => step.event.action === 'reveal'));
  assert.equal('ai' in archive.record, false);
  assert.ok(concurrentVersionCheck);
  let delivered;
  for (let i = 0; i < 100; i++) {
    await ai.flush();
    delivered = (await db.query('SELECT body,delivered_at FROM ai_result_outbox WHERE game_id=$1', [gameId])).rows[0];
    if (delivered?.delivered_at) break; await sleep(50);
  }
  assert.ok(delivered.delivered_at); assert.equal(delivered.body.compatible, true);
  room = await call('POST', '/v1/rooms/' + room.roomId + '/next', { gameId, version: room.game.version });
  assert.notEqual(room.game.gameId, gameId); assert.equal((await stored(room)).ai.allocated, true);
  execFileSync('docker', ['stop', '-t', '10', process.env.AI_SUITE_CONTAINER ?? 'backend-ai-test'], { stdio: 'ignore' });
  const fallbackStarted = performance.now();
  for (let i = 0; i < 30 && (await stored(room)).ai.fallbacks === 0; i++) room = await tick(room);
  const fallbackState = await stored(room), outageMs = performance.now() - fallbackStarted;
  assert.ok(fallbackState.ai.fallbacks > 0); assert.equal(fallbackState.ai.degraded, true);
  assert.equal(room.game.phase, 'play');
  await register(); const offlineStart = performance.now();
  const offline = await call('POST', '/v1/rooms/quick'); rooms.push(offline.roomId);
  const offlineState = await stored(offline); assert.equal(offlineState.ai.allocated, false);
  assert.equal(new Set([...offlineState.hands.flat(), ...offlineState.kitty]).size, 54);
  times.sort((a, b) => a - b);
  const report = { scope: 'Real NestJS HTTP + PostgreSQL + released unified AI image; short functional run',
    completeGames: 1, modelActions: final.ai.modelActions, fallbacksInHealthyGame: final.ai.fallbacks,
    concurrentRoomVersionCheck: concurrentVersionCheck, propsAndRevealHistoryCompatible: true,
    settlementDelivered: true, rematchAllocated: true, outageFallback: true,
    outageScenarioMs: outageMs, offlineAllocationMs: performance.now() - offlineStart,
    botHttpMeanMs: times.reduce((sum, n) => sum + n, 0) / times.length,
    botHttpP95Ms: times[Math.ceil(times.length * .95) - 1] };
  writeFileSync('out/ai-integration.json', JSON.stringify(report, null, 2)); console.log(JSON.stringify(report));
} finally {
  ai.onModuleDestroy();
  if (rooms.length) await db.query('DELETE FROM rooms WHERE id=ANY($1::uuid[])', [rooms]);
  if (users.length) await db.query('DELETE FROM users WHERE id=ANY($1::uuid[])', [users]);
  await app.close();
}
