import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createDealerServer } from '../dist/server.js';
import { fixture, request } from './helpers.mjs';

test('authenticated internal API allocates, freezes policies, settles and survives retries', async t => {
  const f = await fixture(t), token = 'internal-test-api-key-at-least-24';
  const server = createDealerServer(f.dealer, token);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port;
  const call = (path, body, auth = token) => fetch(url + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + auth, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const health = await (await fetch(url + '/healthz')).json();
  assert.equal(health.status, 'ready'); assert.equal('cards' in health, false);
  assert.equal((await call('/v1/deals', request(), 'wrong')).status, 401);
  const input = request();
  const allocated = await (await call('/v1/deals', input)).json();
  assert.equal(allocated.meta.source, 'pool');
  assert.deepEqual(await (await call('/v1/deals', input)).json(), allocated);
  assert.equal((await call('/v1/policies', { gameId: input.gameId, landlordSeat: 1 })).status, 200);
  const result = { gameId: input.gameId, userId: input.userId, landlordSeat: 1, winnerSeat: 2, status: 'completed', compatible: true };
  assert.equal((await (await call('/v1/results', result)).json()).included, true);
  assert.equal((await call('/v1/results', { ...result, winnerSeat: 1 })).status, 409);
  assert.equal((await call('/v1/deals', { ...input, gameId: 'bad id' })).status, 400);
  assert.equal((await call('/missing', {})).status, 404);
  assert.equal((await call('/v1/deals', { extra: 'x'.repeat(9000) })).status, 413);
});
