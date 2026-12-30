import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { Dealer, DealerStore, encryptFile, randomDeal, physicalDeal, layoutHash, validateDeal, newDifficulty, observe } from '../dist/index.js';
import { candidate, fixture, header, request } from './helpers.mjs';

test('physical deck, rank quantities, cyclic identity and mirror order', () => {
  for (let n = 0; n < 100; n++) {
    const deal = randomDeal(); validateDeal(deal);
    for (const rotation of [0, 1, 2]) {
      const physical = physicalDeal(deal, rotation);
      assert.equal(new Set([...physical.hands.flat(), ...physical.kitty]).size, 54);
      assert.deepEqual(physical.hands.map(h => h.length), [17, 17, 17]);
      assert.equal(physical.openingSeat, (deal.openingSeat + rotation) % 3);
    }
    assert.equal(layoutHash(deal), layoutHash({ ...deal, hands: [deal.hands[1], deal.hands[2], deal.hands[0]], openingSeat: 2 }));
    assert.notEqual(layoutHash(deal), layoutHash({ ...deal, hands: [deal.hands[0], deal.hands[2], deal.hands[1]] }));
  }
  const broken = randomDeal(); broken.hands[0][0] = 99;
  assert.throws(() => validateDeal(broken), /INVALID_RANK/);
});
test('allocations survive restart and retries never consume another candidate', async t => {
  const f = await fixture(t);
  const input = request(); const first = f.dealer.allocate(input);
  assert.equal(first.meta.source, 'pool');
  assert.deepEqual(f.dealer.allocate(input), first);
  assert.equal(f.store.health().available, 14);
  const second = new DealerStore(join(f.directory, 'state.sqlite')); t.after(() => second.close());
  assert.deepEqual(new Dealer(second).allocate(input), first);
  assert.throws(() => f.dealer.allocate({ ...input, userId: 'other-user' }), /GAME_ID_CONFLICT/);
});
test('empty stock and ineligible rooms fall back, malformed requests are rejected', async t => {
  const f = await fixture(t, 1);
  assert.equal(f.dealer.allocate(request()).meta.reason, 'pool-empty');
  assert.equal(f.dealer.allocate(request(undefined, { mode: 'friends' })).meta.reason, 'ineligible-room');
  assert.equal(f.store.health().available, 1);
  assert.throws(() => f.dealer.allocate(request(undefined, { humanSeat: 3 })), /INVALID_SEAT/);
  assert.throws(() => f.dealer.allocate(request(undefined, { profile: 'anything' })), /INVALID_PROFILE/);
  assert.throws(() => f.dealer.allocate(request(undefined, { rulesVersion: 4 })), /INCOMPATIBLE_RULES/);
});
test('natural mixture needs no pool and remains a valid immutable deal', async t => {
  const f = await fixture(t, 1, { naturalShuffleProbability: 1 });
  const allocation = f.dealer.allocate(request());
  assert.equal(allocation.meta.reason, 'natural-mixture');
  assert.equal(allocation.meta.candidateId, null);
  assert.equal(f.store.health().available, 1);
});
test('opponent policies lock once and human farmer teammate stays Net', async t => {
  const f = await fixture(t);
  const allocation = f.dealer.allocate(request());
  const policies = f.dealer.policies(allocation.gameId, 1);
  assert.deepEqual(policies, ['human', 'net', 'net']);
  assert.deepEqual(f.dealer.policies(allocation.gameId, 1), policies);
  assert.throws(() => f.dealer.policies(allocation.gameId, 2), /LANDLORD_CONFLICT/);
  const strong = f.dealer.allocate(request(undefined, { profile: 'expert', humanSeat: 2, computers: [true, true, false] }));
  assert.deepEqual(f.dealer.policies(strong.gameId, 2), ['net', 'net', 'human']);
});
test('settlement is idempotent, checks role and scores farmer teammate wins', async t => {
  const f = await fixture(t, 15, { automaticDifficulty: true });
  const allocation = f.dealer.allocate(request()); f.dealer.policies(allocation.gameId, 1);
  const result = { gameId: allocation.gameId, userId: 'test-user', landlordSeat: 1, winnerSeat: 2, status: 'completed', compatible: true };
  const first = f.dealer.settle(result);
  assert.equal(first.win, true); assert.equal(first.included, true);
  assert.deepEqual(f.dealer.settle(result), first);
  assert.equal(f.dealer.state('test-user').history.length, 1);
  assert.throws(() => f.dealer.settle({ ...result, winnerSeat: 1 }), /RESULT_CONFLICT/);
  const other = f.dealer.allocate(request()); f.dealer.policies(other.gameId, 0);
  assert.throws(() => f.dealer.settle({ ...result, gameId: other.gameId }), /LANDLORD_CONFLICT/);
});
test('aborted, incompatible and stale-profile matches never lower difficulty', async t => {
  const f = await fixture(t);
  for (const [status, compatible] of [['aborted', true], ['fault', true], ['completed', false]]) {
    const allocation = f.dealer.allocate(request());
    assert.equal(f.dealer.settle({ gameId: allocation.gameId, userId: 'test-user', landlordSeat: 0,
      winnerSeat: 1, status, compatible }).included, false);
  }
  const old = f.dealer.allocate(request());
  f.dealer.allocate(request(undefined, { profile: 'expert' }));
  assert.equal(f.dealer.settle({ gameId: old.gameId, userId: 'test-user', landlordSeat: 0,
    winnerSeat: 1, status: 'completed', compatible: true }).included, false);
});
test('controller has warmup, role gate, bounded steps and six-game cooldown', () => {
  let state = newDifficulty();
  for (let i = 0; i < 11; i++) state = observe(state, { gameId: String(i), role: i % 2 ? 'farmer' : 'landlord', win: false });
  assert.equal(state.challenge, 0.5);
  state = observe(state, { gameId: '11', role: 'farmer', win: false });
  assert.equal(state.challenge, 0.45); assert.equal(state.cooldown, 6);
  for (let i = 0; i < 6; i++) {
    state = observe(state, { gameId: 'cool-' + i, role: i % 2 ? 'farmer' : 'landlord', win: false });
    assert.equal(state.challenge, 0.45);
  }
  state = observe(state, { gameId: 'next', role: 'farmer', win: false });
  assert.equal(state.challenge, 0.4);
  let oneRole = newDifficulty();
  for (let i = 0; i < 60; i++) oneRole = observe(oneRole, { gameId: String(i), role: 'farmer', win: true });
  assert.equal(oneRole.challenge, 0.5); assert.equal(oneRole.history.length, 40);
});
test('optional automatic profile change waits at boundary and clears evidence without moving challenge', () => {
  const base = { ...newDifficulty(), challenge: 1, boundaryGames: 11, history: Array.from({ length: 20 }, (_, i) => ({
    gameId: String(i), role: i % 2 ? 'landlord' : 'farmer', win: true,
  })) };
  const disabled = observe(base, { gameId: 'last', role: 'farmer', win: true }, true, false);
  assert.equal(disabled.profile, 'standard');
  const enabled = observe(base, { gameId: 'last', role: 'farmer', win: true }, true, true);
  assert.equal(enabled.profile, 'expert'); assert.equal(enabled.challenge, 1); assert.equal(enabled.history.length, 0);
});
test('redraw settlement records actual random source rather than discarded initial pool label', async t => {
  const f = await fixture(t);
  const allocation = f.dealer.allocate(request());
  const result = f.dealer.settle({ gameId: allocation.gameId, userId: 'test-user', landlordSeat: 0,
    winnerSeat: 1, status: 'completed', compatible: true, dealRound: 3 });
  assert.equal(result.actualSource, 'shuffle'); assert.equal(result.dealRound, 3);
  assert.equal(f.dealer.state('test-user').history[0].dealSource, 'shuffle');
});
test('wrong keys, ciphertext and authenticated header tampering import no rows', async t => {
  const f = await fixture(t);
  const empty = new DealerStore(':memory:'); t.after(() => empty.close());
  await assert.rejects(empty.importPack(f.encrypted, randomBytes(32), true), /AUTHENTICATION/);
  const bytes = readFileSync(f.encrypted); bytes[bytes.length - 20] ^= 1;
  const tampered = join(f.directory, 'tampered.enc'); writeFileSync(tampered, bytes);
  await assert.rejects(empty.importPack(tampered, f.key, true), /AUTHENTICATION/);
  const changed = readFileSync(f.encrypted); changed[20] ^= 1; writeFileSync(tampered, changed);
  await assert.rejects(empty.importPack(tampered, f.key, true));
  assert.equal(empty.health().available, 0);
});
test('demo packs are gated and repeated imports are idempotent', async t => {
  const f = await fixture(t);
  const empty = new DealerStore(':memory:'); t.after(() => empty.close());
  await assert.rejects(empty.importPack(f.encrypted, f.key), /DEMO_PACK_DISABLED/);
  const before = f.store.health().available;
  assert.equal((await f.store.importPack(f.encrypted, f.key, true)).duplicateBatch, true);
  assert.equal(f.store.health().available, before);
  await assert.rejects(encryptFile(f.plaintext, join(f.directory, 'bad.enc'),
    header(15, { purpose: 'production' }), f.key), /UNVALIDATED_PRODUCTION_PACK/);
});
test('duplicate records and later malformed rows roll back staged imports', async t => {
  const f = await fixture(t);
  const empty = new DealerStore(':memory:'); t.after(() => empty.close());
  const record = candidate();
  writeFileSync(f.plaintext, [record, record].map(r => JSON.stringify(r)).join('\n') + '\n');
  await encryptFile(f.plaintext, f.encrypted, header(2), f.key);
  await assert.rejects(empty.importPack(f.encrypted, f.key, true), /DUPLICATE_PACK_RECORD/);
  assert.equal(empty.health().available, 0);
  assert.equal(empty.db.prepare('SELECT count(*) AS n FROM candidates').get().n, 0);
  const rows = Array.from({ length: 202 }, () => candidate());
  rows.at(-1).hands[0][0] = 99;
  writeFileSync(f.plaintext, rows.map(r => JSON.stringify(r)).join('\n') + '\n');
  await encryptFile(f.plaintext, f.encrypted, header(rows.length), f.key);
  await assert.rejects(empty.importPack(f.encrypted, f.key, true), /INVALID_RANK/);
  assert.equal(empty.db.prepare('SELECT count(*) AS n FROM candidates').get().n, 0);
  assert.equal(empty.db.prepare('SELECT count(*) AS n FROM batches').get().n, 0);
});
test('batch identity covers plaintext content and active backend version is bound', async t => {
  const f = await fixture(t), empty = new DealerStore(':memory:'); t.after(() => empty.close());
  const meta = header(1);
  writeFileSync(f.plaintext, JSON.stringify(candidate()) + '\n');
  await encryptFile(f.plaintext, f.encrypted, meta, f.key);
  await empty.importPack(f.encrypted, f.key, true);
  writeFileSync(f.plaintext, JSON.stringify(candidate()) + '\n');
  await encryptFile(f.plaintext, f.encrypted, meta, f.key);
  await assert.rejects(empty.importPack(f.encrypted, f.key, true), /BATCH_ID_CONFLICT/);
  await encryptFile(f.plaintext, f.encrypted, header(1, { backendRevision: 'f'.repeat(40) }), f.key);
  await assert.rejects(empty.importPack(f.encrypted, f.key, true), /BACKEND_REVISION_MISMATCH/);
  assert.equal(empty.health().available, 1);
});
test('staging recovery cannot discard active batches', async t => {
  const f = await fixture(t);
  const id = randomUUID();
  f.store.db.prepare('INSERT INTO batches(id,manifest_hash,header,status) VALUES(?,?,?,?)').run(id, 'x', '{}', 'staging');
  assert.equal(f.store.discardStaging(id).discarded, id);
  const active = f.store.db.prepare("SELECT id FROM batches WHERE status='active' LIMIT 1").get().id;
  assert.throws(() => f.store.discardStaging(active), /STAGING_BATCH_NOT_FOUND/);
  assert.equal(f.store.health().available, 15);
});
test('different batches cannot reissue the same point layout', async t => {
  const f = await fixture(t);
  const same = { ...f.records[0], candidateId: randomUUID(), openingSeat: 2 };
  writeFileSync(f.plaintext, JSON.stringify(same) + '\n');
  await encryptFile(f.plaintext, f.encrypted, header(1), f.key);
  assert.equal((await f.store.importPack(f.encrypted, f.key, true)).imported, 0);
  assert.equal(f.store.health().available, 15);
});
test('two processes contend for a single candidate without double consumption', async t => {
  const f = await fixture(t, 1);
  // First record is bucket 0: set both users' difficulty to that bucket.
  for (const user of ['a', 'b']) f.store.db.prepare('INSERT INTO difficulty(owner,state) VALUES(?,?)')
    .run(user, JSON.stringify({ ...newDifficulty(), challenge: 0 }));
  const script = `import { Dealer, DealerStore } from './dealer/dist/index.js';
    const s = new DealerStore(process.argv[1]);
    const d = new Dealer(s, { naturalShuffleProbability: 0, random: () => 0.01 });
    try { console.log(JSON.stringify(d.allocate({ gameId: process.argv[2], userId: process.argv[2],
      humanSeat: 0, mode: 'quick', rulesVersion: 3, computers: [false,true,true] }))); }
    finally { s.close(); }`;
  const child = user => new Promise((resolve, reject) => {
    const process = spawn(globalThis.process.execPath, ['--input-type=module', '-e', script, join(f.directory, 'state.sqlite'), user],
      { cwd: new URL('../..', import.meta.url), stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', error = ''; process.stdout.on('data', data => output += data); process.stderr.on('data', data => error += data);
    process.on('exit', code => code === 0 ? resolve(JSON.parse(output)) : reject(new Error(error)));
  });
  const results = await Promise.all([child('a'), child('b')]);
  assert.equal(results.filter(r => r.meta.source === 'pool').length, 1);
  assert.equal(f.store.health().available, 0);
});
