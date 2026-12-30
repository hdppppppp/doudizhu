import { randomInt } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { decryptVerified, fileSha256, validateCandidate, validateHeader } from './pack.ts';
import { check, digest, type Candidate, type Profile } from './types.ts';

export class DealerStore {
  db: DatabaseSync;
  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=25;
      CREATE TABLE IF NOT EXISTS batches (
        id TEXT PRIMARY KEY, manifest_hash TEXT NOT NULL, header TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('staging','active')), imported INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS candidates (
        id TEXT PRIMARY KEY, layout_hash TEXT UNIQUE NOT NULL, batch TEXT NOT NULL REFERENCES batches(id),
        active INTEGER NOT NULL DEFAULT 0, casual INTEGER NOT NULL, standard INTEGER NOT NULL,
        expert INTEGER NOT NULL, slot INTEGER NOT NULL, record TEXT NOT NULL, consumed_game TEXT UNIQUE);
      CREATE INDEX IF NOT EXISTS pool_casual ON candidates(casual,slot) WHERE active=1 AND consumed_game IS NULL;
      CREATE INDEX IF NOT EXISTS pool_standard ON candidates(standard,slot) WHERE active=1 AND consumed_game IS NULL;
      CREATE INDEX IF NOT EXISTS pool_expert ON candidates(expert,slot) WHERE active=1 AND consumed_game IS NULL;
      CREATE TABLE IF NOT EXISTS games (
        id TEXT PRIMARY KEY, owner TEXT NOT NULL, request_hash TEXT NOT NULL, allocation TEXT NOT NULL,
        landlord INTEGER, policies TEXT, result_hash TEXT, result TEXT);
      CREATE TABLE IF NOT EXISTS difficulty (owner TEXT PRIMARY KEY, state TEXT NOT NULL);
      PRAGMA user_version=1;`);
  }
  transaction<T>(callback: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const value = callback(); this.db.exec('COMMIT'); return value; }
    catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }
  close() { this.db.close(); }
  health() {
    return this.db.prepare('SELECT count(*) AS available FROM candidates WHERE active=1 AND consumed_game IS NULL').get();
  }
  discardStaging(poolVersion: string) {
    return this.transaction(() => {
      const batch = this.db.prepare('SELECT status FROM batches WHERE id=?').get(poolVersion);
      check(batch?.status === 'staging', 'STAGING_BATCH_NOT_FOUND', 404);
      this.db.prepare('DELETE FROM candidates WHERE batch=? AND active=0').run(poolVersion);
      this.db.prepare('DELETE FROM batches WHERE id=? AND status=?').run(poolVersion, 'staging');
      return { discarded: poolVersion };
    });
  }
  availableBuckets(profile: Profile, nearby: number[]): number[] {
    check(['casual', 'standard', 'expert'].includes(profile), 'INVALID_PROFILE');
    const query = this.db.prepare('SELECT 1 FROM candidates WHERE active=1 AND consumed_game IS NULL AND ' + profile + '=? LIMIT 1');
    return nearby.filter(bucket => !!query.get(bucket));
  }
  take(profile: Profile, bucket: number, gameId: string): { record: Candidate; poolVersion: string } | null {
    // Profile is a closed enum, never an untrusted column name.
    check(['casual', 'standard', 'expert'].includes(profile), 'INVALID_PROFILE');
    const pivot = randomInt(0x7fffffff);
    const base = 'SELECT id,record,batch FROM candidates WHERE active=1 AND consumed_game IS NULL AND ' + profile + '=?';
    const row = this.db.prepare(base + ' AND slot>=? ORDER BY slot LIMIT 1').get(bucket, pivot)
      ?? this.db.prepare(base + ' AND slot<? ORDER BY slot LIMIT 1').get(bucket, pivot);
    if (!row) return null;
    const changed = this.db.prepare('UPDATE candidates SET consumed_game=? WHERE id=? AND consumed_game IS NULL').run(gameId, row.id!);
    check(changed.changes === 1, 'CANDIDATE_CONFLICT', 409);
    return { record: JSON.parse(String(row.record)), poolVersion: String(row.batch) };
  }
  async importPack(path: string, key: Buffer, allowDemo = false) {
    // Authenticate to a restricted temporary file before parsing any rows.
    const verified = await decryptVerified(path, key);
    let created = false;
    try {
      validateHeader(verified.header, allowDemo);
      const header = verified.header, hash = digest({ header, recordsSha256: await fileSha256(verified.path) });
      const existing = this.db.prepare('SELECT status,manifest_hash,imported FROM batches WHERE id=?').get(header.poolVersion);
      if (existing) {
        check(existing.status === 'active' && existing.manifest_hash === hash, 'BATCH_ID_CONFLICT', 409);
        return { imported: Number(existing.imported), duplicateBatch: true };
      }
      this.transaction(() => {
        this.db.prepare('INSERT INTO batches(id,manifest_hash,header,status) VALUES(?,?,?,?)')
          .run(header.poolVersion, hash, JSON.stringify(header), 'staging');
      });
      created = true;
      let count = 0, imported = 0;
      const seenIds = new Set<string>(), seenLayouts = new Set<string>();
      const lines = createInterface({ input: createReadStream(verified.path), crlfDelay: Infinity });
      let batch: Candidate[] = [];
      const insert = () => this.transaction(() => {
        const statement = this.db.prepare(`INSERT INTO candidates(id,layout_hash,batch,casual,standard,expert,slot,record)
          VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(layout_hash) DO NOTHING`);
        for (const record of batch) {
          const labels = record.bucketByProfile;
          const result = statement.run(record.candidateId, record.layoutHash, header.poolVersion,
            labels.casual, labels.standard, labels.expert, randomInt(0x7fffffff), JSON.stringify(record));
          imported += Number(result.changes);
        }
        batch = [];
      });
      for await (const line of lines) {
        check(Buffer.byteLength(line) <= 4096, 'RECORD_TOO_LARGE');
        const record: unknown = JSON.parse(line);
        validateCandidate(record);
        check(!seenIds.has(record.candidateId) && !seenLayouts.has(record.layoutHash), 'DUPLICATE_PACK_RECORD');
        seenIds.add(record.candidateId); seenLayouts.add(record.layoutHash);
        batch.push(record); count++;
        check(count <= header.recordCount, 'RECORD_COUNT_MISMATCH');
        if (batch.length === 200) insert();
      }
      if (batch.length) insert();
      check(count === header.recordCount, 'RECORD_COUNT_MISMATCH');
      this.transaction(() => {
        const bound = this.db.prepare("SELECT header FROM batches WHERE status='active' LIMIT 1").get();
        check(!bound || JSON.parse(String(bound.header)).backendRevision === header.backendRevision, 'BACKEND_REVISION_MISMATCH');
        const active = Number(this.health()!.available);
        check(active + imported <= 10000, 'POOL_CAPACITY_EXCEEDED');
        this.db.prepare('UPDATE candidates SET active=1 WHERE batch=?').run(header.poolVersion);
        this.db.prepare('UPDATE batches SET status=?,imported=? WHERE id=?').run('active', imported, header.poolVersion);
      });
      created = false;
      return { imported, duplicateBatch: false };
    } finally {
      try {
        if (created) this.transaction(() => {
          this.db.prepare('DELETE FROM candidates WHERE batch=? AND active=0').run(verified.header.poolVersion);
          this.db.prepare('DELETE FROM batches WHERE id=? AND status=?').run(verified.header.poolVersion, 'staging');
        });
      } finally { verified.cleanup(); }
    }
  }
}
