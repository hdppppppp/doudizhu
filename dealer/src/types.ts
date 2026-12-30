import { createHash } from 'node:crypto';

export const MODEL_SHA256 = '1d83b2e712c660ac5bacb5602fb879327f90e38f343d007ed433382817e7a672';
export const PROFILES = ['casual', 'standard', 'expert'] as const;
export type Profile = typeof PROFILES[number];
export type Seat = 0 | 1 | 2;
export const NET_PROBABILITY = { casual: 0.25, standard: 0.6, expert: 1 } as const;
export const CONTROLLER_VERSION = 'bounded-role-window-v1';
export const POLICY_HASH = createHash('sha256').update(JSON.stringify({
  protocol: 1, auction: 'rules-v3', play: 'pure', probabilities: NET_PROBABILITY,
  teammate: 'net', proxy: ['basic', 'planner', 'net'], proxyWeights: [1, 1, 1],
  bucket: 'frozen-quantiles-v1', allPass: 'neutral-0.5',
})).digest('hex');

export class DealerError extends Error {
  code: string;
  status: number;
  constructor(code: string, status = 400) { super(code); this.code = code; this.status = status; }
}
export function check(condition: unknown, code: string, status = 400): asserts condition {
  if (!condition) throw new DealerError(code, status);
}
export function object(value: unknown): asserts value is Record<string, unknown> {
  check(!!value && typeof value === 'object' && !Array.isArray(value), 'INVALID_OBJECT');
}
export function seat(value: unknown): asserts value is Seat {
  check(Number.isInteger(value) && Number(value) >= 0 && Number(value) <= 2, 'INVALID_SEAT');
}
export function identifier(value: unknown): asserts value is string {
  check(typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value), 'INVALID_ID');
}
export function profile(value: unknown): asserts value is Profile {
  check(PROFILES.includes(value as Profile), 'INVALID_PROFILE');
}
export function digest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}
export interface RankDeal { hands: [number[], number[], number[]]; bottom: number[]; openingSeat: Seat; }
export interface Candidate extends RankDeal {
  candidateId: string;
  layoutHash: string;
  focusSeat: 0;
  proxyScoreByProfile: Record<Profile, number>;
  bucketByProfile: Record<Profile, number>;
  allPassFraction: number;
}
export interface PoolHeader {
  schemaVersion: 1;
  poolVersion: string;
  purpose: 'demo' | 'production';
  modelSha256: string;
  rulesVersion: 3;
  backendRevision: string;
  policyBundleHash: string;
  evaluationProtocolHash: string;
  quality: { status: 'experimental' | 'validated'; [key: string]: unknown };
  recordCount: number;
}
export interface PoolPack { header: PoolHeader; records: Candidate[]; }
export interface Observation { gameId: string; role: 'landlord' | 'farmer'; win: boolean; dealSource?: 'pool' | 'shuffle'; dealRound?: number; }
export interface DifficultyState {
  version: string;
  challenge: number;
  profile: Profile;
  cooldown: number;
  boundaryGames: number;
  history: Observation[];
}
export interface AllocateRequest {
  gameId: string;
  userId: string;
  humanSeat: Seat;
  mode: 'quick' | 'friends';
  rulesVersion: 3;
  computers: [boolean, boolean, boolean];
  profile?: Profile;
}
export interface Allocation {
  gameId: string;
  userId: string;
  humanSeat: Seat;
  dealRound: 1;
  cards: { hands: [string[], string[], string[]]; kitty: string[]; openingSeat: Seat };
  meta: {
    source: 'pool' | 'shuffle';
    reason: string;
    challenge: number;
    profile: Profile;
    requestedBucket: number | null;
    actualBucket: number | null;
    candidateId: string | null;
    poolVersion: string | null;
    rulesVersion: 3;
    policyBundleHash: string;
    controllerVersion: string;
    eligible: boolean;
  };
}
export interface ResultRequest {
  gameId: string;
  userId: string;
  landlordSeat: Seat;
  winnerSeat: Seat;
  status: 'completed' | 'aborted' | 'fault';
  compatible: boolean;
  dealRound: 1 | 2 | 3;
}
