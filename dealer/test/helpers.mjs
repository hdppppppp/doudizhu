import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomDeal, layoutHash, MODEL_SHA256, POLICY_HASH, DealerStore, Dealer, encryptFile } from '../dist/index.js';

export function header(count, overrides = {}) {
  return { schemaVersion: 1, poolVersion: randomUUID(), purpose: 'demo', modelSha256: MODEL_SHA256,
    rulesVersion: 3, backendRevision: 'e181581182b672c2f42cde0dfd242d496d2ce607', policyBundleHash: POLICY_HASH,
    evaluationProtocolHash: '1'.repeat(64), quality: { status: 'experimental' }, recordCount: count, ...overrides };
}
export function candidate(bucket = 2) {
  const deal = randomDeal();
  return { ...deal, candidateId: randomUUID(), focusSeat: 0, layoutHash: layoutHash(deal), allPassFraction: 0,
    proxyScoreByProfile: { casual: 1 - bucket / 4, standard: 1 - bucket / 4, expert: 1 - bucket / 4 },
    bucketByProfile: { casual: bucket, standard: bucket, expert: bucket } };
}
export async function fixture(t, count = 15, options = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'dealer-test-'));
  const store = new DealerStore(join(directory, 'state.sqlite'));
  t.after(() => { try { store.close(); } catch {} rmSync(directory, { recursive: true, force: true }); });
  const records = Array.from({ length: count }, (_, i) => candidate(i % 5));
  const key = randomBytes(32), plaintext = join(directory, 'records.jsonl'), encrypted = join(directory, 'pack.enc');
  writeFileSync(plaintext, records.map(r => JSON.stringify(r)).join('\n') + '\n');
  await encryptFile(plaintext, encrypted, header(count), key);
  await store.importPack(encrypted, key, true);
  const dealer = new Dealer(store, { naturalShuffleProbability: 0, random: () => 0.5, ...options });
  return { directory, store, dealer, records, key, plaintext, encrypted };
}
export function request(gameId = randomUUID(), overrides = {}) {
  return { gameId, userId: 'test-user', humanSeat: 0, mode: 'quick', rulesVersion: 3,
    computers: [false, true, true], ...overrides };
}
