import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test, type TestContext } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { AiClient, aiConfig } from '../src/ai/client';
import { GameAi, rawDecision } from '../src/ai/game-ai';
import { act, applyBotDecision, newGame, view } from '../src/game';
import { rankOf } from '../src/game/cards';
import { choosePlay } from '../src/game/strategy';
import { newRoom, project } from '../src/rooms/room';

const token = 'test-only-ai-key-' + 'x'.repeat(24);
const user = { id: 'test-user', username: 'tester' };
const value = (c: string) => { const r = rankOf(c); return r < 12 ? r + 3 : [17, 20, 30][r - 12]; };
async function remote(t: TestContext, handler: (path: string, body: any) => unknown | Promise<unknown>, timeoutMs = 1000) {
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    const chunks = []; for await (const chunk of request) chunks.push(chunk);
    try {
      const result = await handler(request.url!, JSON.parse(Buffer.concat(chunks).toString('utf8')));
      response.writeHead(200, { 'Content-Type': 'application/json' }); response.end(JSON.stringify(result));
    } catch { response.writeHead(500); response.end('PRIVATE_UPSTREAM_BODY'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise<void>(resolve => server.close(() => resolve())); });
  const address = server.address(); assert.ok(address && typeof address === 'object');
  return new AiClient({ enabled: true, token, baseUrl: 'http://127.0.0.1:' + address.port, timeoutMs, profile: 'expert' });
}
function table(landlord = 1) {
  const now = Date.now(), game = newGame([false, false, false], now);
  game.turn = landlord;
  for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, now);
  for (const seat of [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, now);
  game.computers = [false, true, true]; game.externalBots = true;
  game.ai = { version: 1, userId: user.id, humanSeat: 0, profile: 'expert', allocated: true,
    degraded: false, modelActions: 0, ruleActions: 0, fallbacks: 0 };
  game.deadline = now - 1;
  return game;
}
function expected(game: ReturnType<typeof table>) {
  return { gameId: game.gameId, version: game.version, seat: game.turn, deal: game.deal };
}
function rules(game: ReturnType<typeof table>) {
  return choosePlay(game.hands[game.turn], { seat: game.turn, landlord: game.landlord!,
    target: game.target, counts: game.hands.map(h => h.length), kitty: game.kitty,
    played: game.events.flatMap(e => e.cards ?? []) });
}

test('AI defaults to the local service and remains inactive until a key is configured', () => {
  assert.equal(aiConfig({}).baseUrl, 'http://127.0.0.1:8000');
  assert.equal(aiConfig({}).enabled, false);
  assert.equal(aiConfig({ AI_API_KEY: token }).enabled, true);
  assert.equal(aiConfig({ AI_API_KEY: token, AI_ENABLED: '0' }).enabled, false);
  assert.throws(() => aiConfig({ AI_API_KEY: 'short' }), /AI_API_KEY_TOO_SHORT/);
  assert.throws(() => aiConfig({ AI_BASE_URL: 'http://user:pass@localhost' }), /INVALID_AI_BASE_URL/);
});

test('allocation replaces the entire deck before projection and survives JSON restore privately', async t => {
  const room = newRoom('room', '123456', user, true, Date.now()), cards = structuredClone(room.game!);
  cards.hands = [cards.hands[1], cards.hands[2], cards.hands[0]];
  let calls = 0;
  const client = await remote(t, (_path, body) => { calls++; return { ...body, dealRound: 1,
    cards: { hands: cards.hands, kitty: cards.kitty, openingSeat: 1 } }; });
  const ai = new GameAi(client); await ai.prepare(room, Date.now());
  assert.equal(room.game!.ai!.allocated, true); assert.equal(room.game!.externalBots, true);
  assert.deepEqual(room.game!.hands, cards.hands); assert.equal(room.game!.turn, 1);
  assert.deepEqual(room.game!.replay!.deals[0].hands, cards.hands);
  assert.deepEqual(room.game!.replay!.deals[0].kitty, cards.kitty);
  assert.notEqual(room.game!.replay!.deals[0].hands[0], room.game!.hands[0]);
  const restored = JSON.parse(JSON.stringify(room)); await ai.prepare(restored, Date.now());
  assert.equal(calls, 1);
  const projected = project(restored, user, Date.now()).game!;
  assert.equal('ai' in projected, false); assert.equal('externalBots' in projected, false);
  assert.equal('replay' in projected, false);
  assert.equal('hands' in projected, false); assert.equal(JSON.stringify(projected).includes(token), false);
});

test('an invalid allocation keeps the complete local deck and marks calibration incompatible', async t => {
  const room = newRoom('room', '123456', user, true, Date.now()), hands = structuredClone(room.game!.hands);
  const client = await remote(t, (_path, body) => ({ ...body, dealRound: 1,
    cards: { hands: [hands[0], hands[0], hands[0]], kitty: hands[0].slice(0, 3) } }));
  await new GameAi(client).prepare(room, Date.now());
  assert.deepEqual(room.game!.hands, hands); assert.equal(room.game!.ai!.allocated, false);
  assert.equal(room.game!.ai!.degraded, true);
});

test('the integrated API drives a bot turn, excludes props, and commits exactly one legal action', async t => {
  const game = table(), before = game.version;
  game.events.push({ version: before, deal: 1, seat: 0, action: 'use-prop', prop: 'recorder',
    remaining: 17, auto: false, at: Date.now() });
  const action = rules(game), paths: string[] = [];
  const client = await remote(t, (path, body) => {
    paths.push(path);
    if (path === '/v1/policies') return { gameId: game.gameId, policies: ['human', 'net', 'net'] };
    assert.equal(path, '/v1/play'); assert.deepEqual(body.history, []);
    return { gameId: game.gameId, seat: body.seat, state_version: body.state_version, action, policy: 'net' };
  });
  await new GameAi(client).progress(game, Date.now());
  assert.deepEqual(paths, ['/v1/policies', '/v1/play']);
  assert.equal(game.version, before + 1); assert.deepEqual(game.events.at(-1)!.cards, action);
  assert.equal(game.ai!.modelActions, 1); assert.equal(game.ai!.fallbacks, 0);
  assert.equal('ai' in view(game, 0, Date.now()), false);
});

test('fixed rules policy does not invoke inference and is retained across turns', async t => {
  const game = table(); let calls = 0;
  const client = await remote(t, path => { calls++; assert.equal(path, '/v1/policies');
    return { gameId: game.gameId, policies: ['human', 'rules', 'net'] }; });
  await new GameAi(client).progress(game, Date.now());
  assert.equal(calls, 1); assert.equal(game.ai!.ruleActions, 1); assert.equal(game.ai!.degraded, false);
});

test('illegal model cards fall back to rules without applying any partial mutation', async t => {
  const game = table(), before = game.version; game.ai!.policies = ['human', 'net', 'net'];
  const card = game.hands[game.turn][0];
  const client = await remote(t, (_path, body) => ({ gameId: game.gameId, seat: body.seat,
    state_version: body.state_version, action: [card, card], policy: 'net' }));
  await new GameAi(client).progress(game, Date.now());
  assert.equal(game.version, before + 1); assert.equal(game.ai!.modelActions, 0);
  assert.equal(game.ai!.degraded, true); assert.equal(game.ai!.fallbacks, 1);
  assert.equal(game.ai!.ruleActions, 1);
});

test('a response arriving for a replaced version cannot commit a move', async t => {
  const game = table(), before = game.version; game.ai!.policies = ['human', 'net', 'net'];
  const action = rules(game), hands = structuredClone(game.hands);
  const client = await remote(t, (_path, body) => { game.version++; return { gameId: game.gameId,
    seat: body.seat, state_version: body.state_version, action, policy: 'net' }; });
  await new GameAi(client).progress(game, Date.now());
  assert.equal(game.version, before + 1); assert.deepEqual(game.hands, hands);
  assert.equal(game.ai!.modelActions, 0);
  assert.equal(applyBotDecision(game, { ...expected(game), deal: 3 }, [], Date.now()).applied, false);
});

test('redraws rebuild the actual original deck and use raw decisions with landlord rotation', async t => {
  const game = table(2), initial = structuredClone(game.hands);
  game.deal = 2; game.ai!.policies = ['human', 'net', 'net'];
  const raw = rawDecision(game, 2);
  assert.equal(raw.seat, 0); assert.equal(raw.deal.first.length, 17);
  assert.deepEqual(raw.deal.first, initial[2].filter(c => !game.kitty.includes(c)).map(value));
  const action = rules(game);
  const client = await remote(t, (path, body) => {
    assert.equal(path, '/v1/decide'); assert.deepEqual(body.deal, raw.deal);
    return { seat: 0, state_version: body.state_version, action: action.map(value) };
  });
  await new GameAi(client).progress(game, Date.now()); assert.equal(game.ai!.modelActions, 1);
  const after = rawDecision(game, game.turn);
  assert.deepEqual([...after.deal.first].sort(), [...raw.deal.first].sort());
  assert.equal(after.history.length, 1);
});

test('HTTP failures are redacted and timed out inference falls back within the configured bound', async t => {
  const game = table(), before = game.version; game.ai!.policies = ['human', 'net', 'net'];
  const client = await remote(t, async () => { await sleep(300); throw new Error('PRIVATE'); }, 100);
  const started = Date.now(); await new GameAi(client).progress(game, Date.now());
  assert.ok(Date.now() - started < 2000); assert.equal(game.version, before + 1);
  assert.equal(game.ai!.fallbacks, 1); assert.equal(game.ai!.degraded, true);
  await assert.rejects(client.post('/v1/play', {}), error => error instanceof Error && error.message === 'AI_UNAVAILABLE');
});

test('old games recover to settlement without issuing a model request for every overdue turn', async () => {
  const game = table();
  const client = new AiClient({ enabled: true, token, baseUrl: 'http://127.0.0.1:1', timeoutMs: 100, profile: 'expert' });
  client.post = async () => { assert.fail('overdue recovery must not call AI'); };
  await new GameAi(client).progress(game, Date.now() + 86400000);
  assert.equal(game.phase, 'settled'); assert.equal(game.ai!.degraded, true);
  assert.ok(game.ai!.ruleActions > 0);
});
