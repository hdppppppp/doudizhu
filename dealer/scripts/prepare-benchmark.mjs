// Structural performance fixture, not an AI-evaluated or production-approved pool.
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomDeal, layoutHash, encryptFile, MODEL_SHA256, POLICY_HASH } from '../dist/index.js';
const directory = process.argv[2]; mkdirSync(directory, { recursive: true });
const records = Array.from({ length: 6000 }, (_, i) => {
  const deal = randomDeal(), bucket = i % 5;
  return { ...deal, candidateId: randomUUID(), focusSeat: 0, layoutHash: layoutHash(deal), allPassFraction: 0,
    proxyScoreByProfile: { casual: 1 - bucket / 4, standard: 1 - bucket / 4, expert: 1 - bucket / 4 },
    bucketByProfile: { casual: bucket, standard: bucket, expert: bucket } };
});
const header = { schemaVersion: 1, poolVersion: randomUUID(), purpose: 'demo', modelSha256: MODEL_SHA256, rulesVersion: 3,
  backendRevision: process.env.GITHUB_SHA, policyBundleHash: POLICY_HASH, evaluationProtocolHash: '2'.repeat(64),
  quality: { status: 'experimental', fixture: 'synthetic-structural-performance-only' }, recordCount: records.length };
const key = randomBytes(32), plaintext = join(directory, 'bench.jsonl');
writeFileSync(plaintext, records.map(r => JSON.stringify(r)).join('\n') + '\n', { mode: 0o600 });
await encryptFile(plaintext, join(directory, 'bench.enc'), header, key);
writeFileSync(join(directory, 'bench.key'), key.toString('base64') + '\n', { mode: 0o644 });
writeFileSync(join(directory, 'dealer_api_key'), randomBytes(32).toString('hex'), { mode: 0o644 });
