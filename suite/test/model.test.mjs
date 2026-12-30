import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { ModelClient } from '../model.mjs';

test('model bridge serializes work and rejects excess queued tasks', async t => {
  let active = 0, peak = 0;
  const server = createServer(async (request, response) => {
    assert.equal(request.headers.authorization, 'Bearer test-key');
    active++; peak = Math.max(peak, active); await sleep(40); active--;
    response.writeHead(200, { 'Content-Type': 'application/json' }); response.end('{"action":[3]}');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const model = new ModelClient({ baseUrl: 'http://127.0.0.1:' + server.address().port, token: 'test-key', queueCapacity: 2 });
  const first = model.decide({}), second = model.decide({}), third = model.decide({});
  await assert.rejects(model.decide({}), /MODEL_QUEUE_FULL/);
  const values = await Promise.all([first, second, third]);
  assert.equal(peak, 1); assert.deepEqual(values[0], { action: [3] }); model.close();
});
test('errors remain redacted and a failed task cannot jam the queue', async t => {
  let calls = 0;
  const server = createServer((request, response) => {
    calls++;
    response.writeHead(calls === 1 ? 422 : 200, { 'Content-Type': 'application/json' });
    response.end(calls === 1 ? '{"detail":"PRIVATE_HAND"}' : '{"action":[]}');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const model = new ModelClient({ baseUrl: 'http://127.0.0.1:' + server.address().port, token: 'test-key' });
  const first = model.decide({}), second = model.decide({});
  await assert.rejects(first, /MODEL_422/); assert.deepEqual(await second, { action: [] }); model.close();
  await assert.rejects(model.decide({}), /MODEL_STOPPED/);
});
