import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { compilePool, type RawBatch } from './calibrate.ts';
import { encryptFile, fileSha256, keyFromFile } from './pack.ts';
import { DealerStore } from './store.ts';
import { check } from './types.ts';

function argument(name: string, fallback?: string): string {
  const index = process.argv.indexOf('--' + name);
  const value = index < 0 ? fallback : process.argv[index + 1];
  check(!!value && !value.startsWith('--'), 'MISSING_' + name.toUpperCase());
  return value;
}
async function main() {
  const command = process.argv[2];
  if (command === 'build-pack') {
    const input = resolve(argument('input-dir')), output = resolve(argument('out'));
    const files = readdirSync(input).filter(name => name.endsWith('.raw.json')).sort();
    check(files.length > 0 && files.length <= 4, 'INVALID_SHARD_COUNT');
    const batches = files.map(file => JSON.parse(readFileSync(join(input, file), 'utf8')) as RawBatch);
    const { pack, report } = compilePool(batches);
    const keyIndex = process.argv.indexOf('--key-file');
    check(pack.header.purpose === 'demo' || keyIndex >= 0, 'PRODUCTION_KEY_FILE_REQUIRED');
    const key = keyIndex >= 0 ? keyFromFile(argument('key-file')) : randomBytes(32);
    mkdirSync(output, { recursive: true });
    const directory = mkdtempSync(join(tmpdir(), 'dealer-build-'));
    try {
      const jsonl = join(directory, 'records.jsonl'), encrypted = join(output, 'deal-pool.enc');
      writeFileSync(jsonl, pack.records.map(record => JSON.stringify(record)).join('\n') + '\n', { mode: 0o600 });
      await encryptFile(jsonl, encrypted, pack.header, key);
      if (pack.header.purpose === 'demo') writeFileSync(join(output, 'DEMO_ONLY.key'), key.toString('base64') + '\n', { mode: 0o600 });
      writeFileSync(join(output, 'manifest.json'), JSON.stringify({ format: 'RDDP1', header: pack.header,
        ciphertextSha256: await fileSha256(encrypted), ciphertextBytes: statSync(encrypted).size }, null, 2) + '\n');
      writeFileSync(join(output, 'evaluation.json'), JSON.stringify(report, null, 2) + '\n');
      console.log(JSON.stringify({ purpose: pack.header.purpose, records: pack.records.length, quality: pack.header.quality.status }));
    } finally { rmSync(directory, { recursive: true, force: true }); }
    return;
  }
  if (command === 'import') {
    const database = resolve(argument('database', process.env.DEALER_DATABASE ?? '/data/dealer.sqlite'));
    const store = new DealerStore(database);
    try {
      console.log(JSON.stringify(await store.importPack(resolve(argument('file')), keyFromFile(resolve(argument('key-file'))),
        process.argv.includes('--allow-demo'))));
    } finally { store.close(); }
    return;
  }
  if (command === 'status') {
    const store = new DealerStore(resolve(argument('database', process.env.DEALER_DATABASE ?? '/data/dealer.sqlite')));
    try { console.log(JSON.stringify(store.health())); } finally { store.close(); }
    return;
  }
  if (command === 'discard-staging') {
    const store = new DealerStore(resolve(argument('database', process.env.DEALER_DATABASE ?? '/data/dealer.sqlite')));
    try { console.log(JSON.stringify(store.discardStaging(argument('pool-version')))); } finally { store.close(); }
    return;
  }
  throw new Error('UNKNOWN_DEALER_COMMAND');
}
main().catch(error => {
  console.error(error instanceof Error && /^[A-Za-z0-9_-]+$/.test(error.message) ? error.message : 'DEALER_COMMAND_FAILED');
  process.exitCode = 1;
});
