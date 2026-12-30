import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';
const require = createRequire(import.meta.url);
const { newGame, act } = require('../backend/dist/game/index.js');
const { sorted, rankOf } = require('../backend/dist/game/cards.js');
const { choosePlay } = require('../backend/dist/game/strategy.js');
const base = process.env.AI_SUITE_URL ?? 'http://127.0.0.1:8000';
const container = process.env.AI_SUITE_CONTAINER ?? 'ai-suite-test';
const reportFile = process.argv[2] ?? 'suite-smoke.json';
const token = execFileSync('docker', ['exec', container, 'cat', '/data/api-key'], { encoding: 'utf8' }).trim();
const times = [], allocations = [], decisions = [], fullGames = [];
async function call(route, body, auth = token) {
  const started = performance.now();
  const response = await fetch(base + route, { method: 'POST', headers: {
    Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json',
  }, body: JSON.stringify(body) });
  const data = await response.json();
  if (auth === token) assert.equal(response.status, 200, JSON.stringify(data));
  return { status: response.status, data, elapsedMs: performance.now() - started };
}
const initialHealth = await (await fetch(base + '/healthz')).json();
assert.equal(initialHealth.status, 'ready'); assert.equal(initialHealth.model.model, 'HyperDou-Net v1.0');
assert.equal(initialHealth.model.modelSha256, '1d83b2e712c660ac5bacb5602fb879327f90e38f343d007ed433382817e7a672');
for (const route of ['/v1/deals', '/v1/play', '/v1/decide', '/v1/results']) {
  assert.equal((await call(route, {}, 'incorrect')).status, 401);
}
const value = card => { const rank = rankOf(card); return rank < 12 ? rank + 3 : [17, 20, 30][rank - 12]; };
for (const ll of [0, 1, 2]) {
  const human = ll === 0 ? 2 : 0;
  const input = { gameId: 'suite-smoke-' + ll, userId: 'suite-tester-' + ll, humanSeat: human,
    mode: 'quick', rulesVersion: 3, computers: [0, 1, 2].map(s => s !== human), profile: 'expert' };
  const { data: allocation } = await call('/v1/deals', input);
  assert.deepEqual((await call('/v1/deals', input)).data, allocation);
  assert.equal(new Set([...allocation.cards.hands.flat(), ...allocation.cards.kitty]).size, 54);
  const { data: fixed } = await call('/v1/policies', { gameId: input.gameId, landlordSeat: ll });
  assert.equal(fixed.policies[human], 'human'); assert.ok(fixed.policies.filter(p => p === 'net').length === 2);
  const game = newGame([false, false, false], 0), history = [];
  game.hands = allocation.cards.hands.map(h => [...h]); game.kitty = [...allocation.cards.kitty];
  game.hands[ll] = sorted([...game.hands[ll], ...game.kitty]); game.landlord = ll;
  game.phase = 'play'; game.turn = ll; game.highBid = 1; game.deadline = 1000000000;
  let checkedRaw = false;
  while (game.phase !== 'settled' && history.length < 256) {
    const seat = game.turn;
    let action;
    if (seat === human) action = choosePlay(game.hands[seat], { seat, landlord: ll,
      counts: game.hands.map(h => h.length), target: game.target, kitty: game.kitty, played: history.flatMap(e => e.action) });
    else {
      const payload = { gameId: input.gameId, state_version: history.length, request_id: input.gameId + '-' + history.length,
        seat, landlordSeat: ll, history };
      const answer = await call('/v1/play', payload); action = answer.data.action; times.push(answer.elapsedMs);
      assert.equal(answer.data.policy, 'net');
      assert.equal(answer.data.state_version, history.length);
      if (!checkedRaw) {
        const rotated = s => (s - ll + 3) % 3;
        const rawPayload = { request_id: 'raw-parity-' + ll, state_version: history.length, seat: rotated(seat), mode: 'pure',
          deal: { first: allocation.cards.hands[ll].map(value), second: allocation.cards.hands[(ll + 1) % 3].map(value),
            third: allocation.cards.hands[(ll + 2) % 3].map(value), bottom: allocation.cards.kitty.map(value) },
          history: history.map(e => ({ seat: rotated(e.seat), action: e.action.map(value) })) };
        const raw = await call('/v1/decide', rawPayload);
        assert.deepEqual([...raw.data.action].sort((a, b) => a - b), action.map(value).sort((a, b) => a - b));
        if (ll === 0) decisions.push({ route: '/v1/decide', request: rawPayload, expected: raw.data });
        checkedRaw = true;
      }
      if (decisions.length < 4) decisions.push({ route: '/v1/play', request: structuredClone(payload), expected: answer.data });
    }
    act(game, seat, action.length ? 'play' : 'pass', { cards: action }, game.deadline - 1);
    history.push({ seat, action });
  }
  assert.equal(game.phase, 'settled'); assert.ok(checkedRaw);
  const settlement = { gameId: input.gameId, userId: input.userId, landlordSeat: ll, winnerSeat: game.winner,
    status: 'completed', compatible: true, dealRound: 1 };
  // Leave the first game open until persistence probes have replayed its decisions.
  if (ll !== 0) {
    const result = await call('/v1/results', settlement);
    assert.equal(result.data.included, true); assert.deepEqual((await call('/v1/results', settlement)).data, result.data);
  }
  allocations.push({ request: input, expected: allocation });
  fullGames.push({ landlordSeat: ll, humanSeat: human, turns: history.length, winnerSeat: game.winner,
    source: allocation.meta.source, bucket: allocation.meta.actualBucket });
}
// End-to-end completed cases above exercise both bot seats; capacity below only tests small raw bursts.
const burstInput = decisions.find(d => d.route === '/v1/decide').request;
const bursts = await Promise.all(Array.from({ length: 4 }, () => call('/v1/decide', burstInput)));
assert.equal(bursts.length, 4);
times.sort((a, b) => a - b);
const peak = Number(execFileSync('docker', ['exec', container, 'cat', '/sys/fs/cgroup/memory.peak'], { encoding: 'utf8' }).trim());
const report = { scope: 'Unified container, real Net, three complete physical-card games; not table capacity',
  limits: { cpus: 2, memoryMiB: 1024, swap: false }, fullGames, illegalActions: 0, modelParityChecks: 3,
  burstRequests: 4, burstSuccesses: 4, modelActions: times.length,
  fullHttpMeanMs: times.reduce((sum, n) => sum + n, 0) / times.length,
  fullHttpP95Ms: times[Math.ceil(times.length * .95) - 1],
  fullHttpP99Ms: times[Math.ceil(times.length * .99) - 1], containerPeakMiB: peak / 1048576 };
writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
writeFileSync(reportFile + '.private', JSON.stringify({ allocations, decisions,
  tokenSha256: createHash('sha256').update(token).digest('hex') }) + '\n', { mode: 0o600 });
console.log(JSON.stringify(report));
