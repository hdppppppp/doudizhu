import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { appendFileSync, closeSync, createReadStream, createWriteStream, fstatSync, mkdtempSync, openSync,
  readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { layoutHash, validateDeal } from './cards.ts';
import { check, identifier, MODEL_SHA256, object, POLICY_HASH, PROFILES, type Candidate, type PoolHeader } from './types.ts';

const MAGIC = Buffer.from('RDDP1\n');
const MAX_FILE_BYTES = 64 * 1024 * 1024;
export function keyFromFile(path: string): Buffer {
  return parseKey(readFileSync(path, 'utf8').trim());
}
export function parseKey(value: string): Buffer {
  check(/^[A-Za-z0-9+/]{43}=$/.test(value), 'INVALID_POOL_KEY');
  const key = Buffer.from(value, 'base64');
  check(key.length === 32 && key.toString('base64') === value, 'INVALID_POOL_KEY');
  return key;
}
export function validateHeader(value: unknown, allowDemo = false): asserts value is PoolHeader {
  object(value);
  check(value.schemaVersion === 1 && value.rulesVersion === 3, 'INCOMPATIBLE_RULES');
  identifier(value.poolVersion);
  check(value.modelSha256 === MODEL_SHA256 && value.policyBundleHash === POLICY_HASH, 'INCOMPATIBLE_POLICY');
  check(typeof value.backendRevision === 'string' && /^[a-f0-9]{40}$/.test(value.backendRevision), 'INVALID_BACKEND_REVISION');
  check(typeof value.evaluationProtocolHash === 'string' && /^[a-f0-9]{64}$/.test(value.evaluationProtocolHash), 'INVALID_PROTOCOL_HASH');
  check(Number.isInteger(value.recordCount) && Number(value.recordCount) > 0 && Number(value.recordCount) <= 10000, 'INVALID_RECORD_COUNT');
  object(value.quality);
  check(value.purpose === 'demo' || value.purpose === 'production', 'INVALID_PACK_PURPOSE');
  check(value.purpose !== 'demo' || allowDemo, 'DEMO_PACK_DISABLED');
  check(value.quality.status === 'experimental' || value.quality.status === 'validated', 'INVALID_QUALITY');
  check(value.purpose !== 'production' || value.quality.status === 'validated', 'UNVALIDATED_PRODUCTION_PACK');
}
export function validateCandidate(value: unknown): asserts value is Candidate {
  validateDeal(value);
  const candidate = value as unknown as Candidate;
  identifier(candidate.candidateId);
  check(candidate.focusSeat === 0, 'INVALID_FOCUS_SEAT');
  check(candidate.layoutHash === layoutHash(candidate), 'INVALID_LAYOUT_HASH');
  object(candidate.proxyScoreByProfile);
  object(candidate.bucketByProfile);
  for (const name of PROFILES) {
    const score = candidate.proxyScoreByProfile[name], bucket = candidate.bucketByProfile[name];
    check(typeof score === 'number' && Number.isFinite(score) && score >= 0 && score <= 1, 'INVALID_PROXY_SCORE');
    check(Number.isInteger(bucket) && bucket >= 0 && bucket <= 4, 'INVALID_BUCKET');
  }
  check(typeof candidate.allPassFraction === 'number' && candidate.allPassFraction >= 0 && candidate.allPassFraction <= 0.34, 'EXCESSIVE_ALL_PASS');
}
export async function encryptFile(input: string, output: string, header: PoolHeader, key: Buffer): Promise<void> {
  validateHeader(header, true);
  check(key.length === 32 && statSync(input).size <= MAX_FILE_BYTES - 65536, 'PACK_SIZE_OR_KEY_INVALID');
  const aad = Buffer.from(JSON.stringify(header)), size = Buffer.alloc(4), iv = randomBytes(12);
  check(aad.length <= 16384, 'HEADER_TOO_LARGE');
  size.writeUInt32BE(aad.length);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const temporary = output + '.partial-' + randomBytes(6).toString('hex');
  try {
    writeFileSync(temporary, Buffer.concat([MAGIC, size, aad, iv]), { mode: 0o600, flag: 'wx' });
    await pipeline(createReadStream(input), cipher, createWriteStream(temporary, { flags: 'a', mode: 0o600 }));
    appendFileSync(temporary, cipher.getAuthTag());
    renameSync(temporary, output);
  } finally { rmSync(temporary, { force: true }); }
}
export async function decryptVerified(input: string, key: Buffer) {
  const fd = openSync(input, 'r');
  let header: PoolHeader, aad: Buffer, iv: Buffer, tag: Buffer, start: number, length: number;
  try {
    length = fstatSync(fd).size;
    check(length >= 40 && length <= MAX_FILE_BYTES && key.length === 32, 'INVALID_PACK_SIZE');
    const prefix = Buffer.alloc(MAGIC.length + 4);
    check(readSync(fd, prefix, 0, prefix.length, 0) === prefix.length && prefix.subarray(0, MAGIC.length).equals(MAGIC), 'INVALID_PACK_MAGIC');
    const headerSize = prefix.readUInt32BE(MAGIC.length);
    check(headerSize > 0 && headerSize <= 16384 && prefix.length + headerSize + 28 < length, 'INVALID_PACK_HEADER');
    aad = Buffer.alloc(headerSize);
    iv = Buffer.alloc(12); tag = Buffer.alloc(16);
    check(readSync(fd, aad, 0, aad.length, prefix.length) === aad.length, 'TRUNCATED_HEADER');
    check(readSync(fd, iv, 0, 12, prefix.length + headerSize) === 12, 'TRUNCATED_IV');
    check(readSync(fd, tag, 0, 16, length - 16) === 16, 'TRUNCATED_TAG');
    start = prefix.length + headerSize + 12;
    try { header = JSON.parse(aad.toString('utf8')); } catch { throw new Error('INVALID_PACK_HEADER'); }
  } finally { closeSync(fd); }
  const directory = mkdtempSync(join(tmpdir(), 'rongxia-pool-'));
  const path = join(directory, 'verified.jsonl');
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(aad); decipher.setAuthTag(tag);
    await pipeline(createReadStream(input, { start, end: length - 17 }), decipher,
      createWriteStream(path, { flags: 'wx', mode: 0o600 }));
    return { header, path, cleanup: () => rmSync(directory, { force: true, recursive: true }) };
  } catch {
    rmSync(directory, { force: true, recursive: true });
    throw new Error('PACK_AUTHENTICATION_FAILED');
  }
}
export async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}
