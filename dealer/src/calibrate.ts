import { randomUUID } from 'node:crypto';
import { layoutHash, validateDeal } from './cards.ts';
import { check, digest, MODEL_SHA256, NET_PROBABILITY, POLICY_HASH, PROFILES,
  type Candidate, type PoolPack, type Profile, type RankDeal } from './types.ts';

export interface Scenario {
  proxy: string; opponents: number[]; opponentCount: number; landlord: number;
  initialUnused: boolean; win: boolean;
}
export interface RawRecord extends RankDeal { focusSeat: 0; scenarios: Scenario[]; }
export interface RawBatch {
  purpose: 'demo' | 'production'; backendRevision: string; records: RawRecord[]; metrics: Record<string, unknown>;
}
function score(scenarios: Scenario[], proxy: string, profile: Profile, neutralRedraw = true): number {
  const rows = scenarios.filter(s => s.proxy === proxy);
  check(rows.length > 0, 'MISSING_PROXY');
  const m = rows[0].opponentCount, landlord = rows[0].landlord;
  check((m === 1 || m === 2) && (landlord === 0 ? m === 2 : m === 1), 'INVALID_SCENARIO_ROLES');
  check(rows.length === 2 ** m, 'INCOMPLETE_SCENARIOS');
  const signatures = new Set<string>();
  let total = 0, sum = 0;
  for (const row of rows) {
    check(row.landlord === landlord && row.opponentCount === m && typeof row.win === 'boolean'
      && typeof row.initialUnused === 'boolean' && row.initialUnused === rows[0].initialUnused
      && Array.isArray(row.opponents), 'INVALID_SCENARIO');
    check(new Set(row.opponents).size === row.opponents.length
      && row.opponents.every(s => (s === 1 || s === 2) && (landlord === 0 || s === landlord)), 'INVALID_OPPONENTS');
    const signature = [...row.opponents].sort().join(',');
    check(!signatures.has(signature), 'DUPLICATE_SCENARIO'); signatures.add(signature);
    const p = NET_PROBABILITY[profile], k = row.opponents.length;
    const weight = p ** k * (1 - p) ** (m - k);
    total += weight;
    sum += weight * (row.initialUnused && neutralRedraw ? 0.5 : Number(row.win));
  }
  check(Math.abs(total - 1) < 1e-9, 'INVALID_SCENARIO_WEIGHTS');
  return sum;
}
export function scenarioScores(scenarios: Scenario[]): Record<Profile, number> {
  return Object.fromEntries(PROFILES.map(profile => [profile,
    ['basic', 'planner', 'net'].reduce((sum, proxy) => sum + score(scenarios, proxy, profile), 0) / 3,
  ])) as Record<Profile, number>;
}
const mean = (a: number[]) => a.reduce((sum, n) => sum + n, 0) / a.length;
function variance(a: number[]) { const m = mean(a); return a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1); }
export function compilePool(batches: RawBatch[], poolVersion = randomUUID()): { pack: PoolPack; report: Record<string, unknown> } {
  check(batches.length > 0 && batches.every(b => b.purpose === batches[0].purpose && b.backendRevision === batches[0].backendRevision), 'MIXED_BATCH_VERSIONS');
  const layouts = new Set<string>();
  const rows: { candidate: Candidate; raw: RawRecord; validation: boolean }[] = [];
  let rejected = 0;
  for (const raw of batches.flatMap(b => b.records)) {
    validateDeal(raw);
    const hash = layoutHash(raw);
    check(!layouts.has(hash), 'DUPLICATE_RAW_LAYOUT'); layouts.add(hash);
    const scores = scenarioScores(raw.scenarios);
    const unused = ['basic', 'planner', 'net'].filter(proxy => raw.scenarios.find(s => s.proxy === proxy)!.initialUnused).length / 3;
    if (unused > 0.34) { rejected++; continue; }
    rows.push({ raw, validation: parseInt(hash.slice(0, 8), 16) % 10 >= 7,
      candidate: { hands: raw.hands, bottom: raw.bottom, openingSeat: raw.openingSeat,
        candidateId: randomUUID(), focusSeat: 0, layoutHash: hash, allPassFraction: unused,
        proxyScoreByProfile: scores, bucketByProfile: { casual: 2, standard: 2, expert: 2 } } });
  }
  check(rows.length > 0, 'NO_ACCEPTABLE_CANDIDATES');
  const training = rows.filter(r => !r.validation);
  check(training.length > 0, 'NO_CALIBRATION_CANDIDATES');
  const thresholds = Object.fromEntries(PROFILES.map(profile => {
    const sorted = training.map(row => row.candidate.proxyScoreByProfile[profile]).sort((a, b) => a - b);
    return [profile, [0.2, 0.4, 0.6, 0.8].map(q => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))])];
  })) as Record<Profile, number[]>;
  const ranges = Object.fromEntries(PROFILES.map(profile => {
    const scores = training.map(row => row.candidate.proxyScoreByProfile[profile]);
    return [profile, { min: Math.min(...scores), max: Math.max(...scores) }];
  })) as Record<Profile, { min: number; max: number }>;
  for (const row of rows) for (const profile of PROFILES) {
    const value = row.candidate.proxyScoreByProfile[profile], range = ranges[profile];
    row.candidate.bucketByProfile[profile] = range.min === range.max ? 2 : value <= range.min ? 4 : value >= range.max ? 0
      : thresholds[profile].filter(c => value < c).length;
  }
  const validation: Record<string, unknown> = {};
  let validated = true;
  for (const profile of PROFILES) {
    const buckets = [0, 1, 2, 3, 4].map(bucket => rows.filter(r => r.validation && r.candidate.bucketByProfile[profile] === bucket)
      .map(r => score(r.raw.scenarios, 'holdout-cautious', profile, false)));
    const first = buckets[0], last = buckets[4];
    const gap = first.length && last.length ? mean(first) - mean(last) : null;
    const lower = first.length > 1 && last.length > 1 && gap !== null
      ? gap - 1.96 * Math.sqrt(variance(first) / first.length + variance(last) / last.length) : null;
    const pass = buckets.every(bucket => bucket.length >= 500) && gap !== null && gap >= 0.1 && lower !== null && lower > 0;
    validated &&= pass;
    validation[profile] = { buckets: buckets.map(b => ({ distinctLayouts: b.length, proxyWinRate: b.length ? mean(b) : null })),
      easiestHardestGap: gap, clusterNormal95Lower: lower, pass };
  }
  const quality = { status: validated ? 'validated' as const : 'experimental' as const,
    calibrationLayouts: training.length, validationLayouts: rows.length - training.length,
    independentValidationProxy: 'holdout-cautious', thresholds, scoreRanges: ranges, validation,
    limitation: 'Proxy outcomes are not calibrated human win probabilities. Small samples remain experimental.' };
  const pack: PoolPack = { header: {
    schemaVersion: 1, poolVersion, purpose: batches[0].purpose, modelSha256: MODEL_SHA256, rulesVersion: 3,
    backendRevision: batches[0].backendRevision, policyBundleHash: POLICY_HASH,
    evaluationProtocolHash: digest({ version: 1, proxies: ['basic', 'planner', 'net'], holdout: 'holdout-cautious',
      partition: 'layout-hash-70-30', auction: 'backend-v3', play: 'net-pure', thresholds: 'calibration-only' }),
    quality, recordCount: rows.length,
  }, records: rows.map(r => r.candidate) };
  return { pack, report: { candidatesGenerated: layouts.size, acceptedCandidates: rows.length, rejectedCandidates: rejected,
    quality, metricsByShard: batches.map(b => b.metrics),
    inventory: Object.fromEntries(PROFILES.map(profile => [profile, [0, 1, 2, 3, 4].map(bucket =>
      rows.filter(r => r.candidate.bucketByProfile[profile] === bucket).length)])) } };
}
