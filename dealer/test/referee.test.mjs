import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { randomDeal } from '../dist/cards.js';

function referee(t) {
  const child = spawn(process.execPath, ['evaluation/bridge.cjs'], { cwd: new URL('..', import.meta.url),
    env: { ...process.env, RULES_PATH: fileURLToPath(new URL('../../backend/dist/game', import.meta.url)) },
    stdio: ['pipe', 'pipe', 'inherit'] });
  const pending = [];
  createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
    const row = JSON.parse(line), promise = pending.shift();
    row.ok ? promise.resolve(row) : promise.reject(new Error(row.error));
  });
  child.on('exit', () => { for (const p of pending) p.reject(new Error('REFEREE_EXITED')); });
  t.after(async () => { child.stdin.end(); await once(child, 'exit'); });
  return (command, values = {}) => new Promise((resolve, reject) => {
    pending.push({ resolve, reject }); child.stdin.write(JSON.stringify({ command, ...values }) + '\n');
  });
}
test('actual rules handle three all-pass rounds and award third opener', async t => {
  const call = referee(t), deals = [0, 1, 2].map(openingSeat => ({ ...randomDeal(), openingSeat }));
  await call('reset', { deals, proxy: 'planner' });
  const auction = await call('auction', { script: Array(9).fill(0) });
  assert.equal(auction.dealRound, 3); assert.equal(auction.landlord, 2); assert.equal(auction.initialUnused, true);
  assert.deepEqual(auction.counts, [17, 17, 20]); assert.equal(auction.phase, 'play');
});
test('actual rules include final rob and complete a legal game', async t => {
  const call = referee(t), deals = [0, 1, 2].map(openingSeat => ({ ...randomDeal(), openingSeat }));
  await call('reset', { deals, proxy: 'planner' });
  let state = await call('auction', { script: [1, 1, 0, 1] });
  assert.equal(state.landlord, 0); assert.equal(state.dealRound, 1);
  assert.equal(state.publicEvents.filter(e => e.action === 'bid').length, 4);
  for (let i = 0; i < 256 && !state.done; i++) {
    const { action } = await call('choose', { policy: 'planner' });
    state = await call('commit', { seat: state.turn, action });
  }
  assert.equal(state.done, true); assert.equal(state.scores.reduce((sum, n) => sum + n, 0), 0);
});
