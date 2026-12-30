import { randomInt } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { physicalDeal, randomDeal } from './cards.ts';
import { newDifficulty, observe } from './controller.ts';
import { DealerStore } from './store.ts';
import { check, CONTROLLER_VERSION, digest, identifier, NET_PROBABILITY, object, POLICY_HASH,
  profile, seat, type Allocation, type AllocateRequest, type DifficultyState, type Profile, type ResultRequest, type Seat } from './types.ts';

export interface DealerOptions {
  naturalShuffleProbability?: number;
  automaticDifficulty?: boolean;
  automaticProfileChanges?: boolean;
  random?: () => number;
}
export class Dealer {
  store: DealerStore;
  natural: number;
  automatic: boolean;
  automaticProfiles: boolean;
  random: () => number;
  constructor(store: DealerStore, options: DealerOptions = {}) {
    this.store = store;
    this.natural = options.naturalShuffleProbability ?? 0.2;
    this.automatic = options.automaticDifficulty ?? false;
    this.automaticProfiles = options.automaticProfileChanges ?? false;
    this.random = options.random ?? (() => randomInt(0x100000000) / 0x100000000);
    check(Number.isFinite(this.natural) && this.natural >= 0 && this.natural <= 1, 'INVALID_SHUFFLE_PROBABILITY');
  }
  state(userId: string): DifficultyState {
    const row = this.store.db.prepare('SELECT state FROM difficulty WHERE owner=?').get(userId);
    return row ? JSON.parse(String(row.state)) : newDifficulty();
  }
  private saveState(userId: string, state: DifficultyState) {
    this.store.db.prepare('INSERT INTO difficulty(owner,state) VALUES(?,?) ON CONFLICT(owner) DO UPDATE SET state=excluded.state')
      .run(userId, JSON.stringify(state));
  }
  allocate(value: unknown): Allocation {
    object(value);
    identifier(value.gameId); identifier(value.userId); seat(value.humanSeat);
    check(value.rulesVersion === 3, 'INCOMPATIBLE_RULES');
    check(value.mode === 'quick' || value.mode === 'friends', 'INVALID_MODE');
    check(Array.isArray(value.computers) && value.computers.length === 3
      && value.computers.every(v => typeof v === 'boolean') && !value.computers[value.humanSeat], 'INVALID_COMPOSITION');
    if (value.profile !== undefined) profile(value.profile);
    const request: AllocateRequest = {
      gameId: value.gameId, userId: value.userId, humanSeat: value.humanSeat, rulesVersion: 3,
      mode: value.mode, computers: value.computers as AllocateRequest['computers'], profile: value.profile,
    };
    const requestHash = digest(request);
    return this.store.transaction(() => {
      const existing = this.store.db.prepare('SELECT request_hash,allocation FROM games WHERE id=?').get(request.gameId);
      if (existing) {
        check(existing.request_hash === requestHash, 'GAME_ID_CONFLICT', 409);
        return JSON.parse(String(existing.allocation));
      }
      let state = this.state(request.userId);
      const botProfile = request.profile ?? state.profile;
      if (state.profile !== botProfile || state.version !== CONTROLLER_VERSION) state = newDifficulty(botProfile);
      const eligible = request.mode === 'quick' && request.computers.filter(Boolean).length === 2;
      const start = performance.now();
      let selected: ReturnType<DealerStore['take']> = null;
      let requestedBucket: number | null = null;
      let reason = eligible ? 'natural-mixture' : 'ineligible-room';
      if (eligible && this.random() >= this.natural) {
        const nearest = Math.round(state.challenge * 4);
        const nearby = [nearest - 1, nearest, nearest + 1].filter(b => b >= 0 && b <= 4);
        const available = this.store.availableBuckets(botProfile, nearby);
        const choices = (available.length ? available : nearby)
          .map(b => ({ bucket: b, weight: Math.exp(-0.5 * ((b / 4 - state.challenge) / 0.2) ** 2) }));
        let draw = this.random() * choices.reduce((sum, c) => sum + c.weight, 0);
        requestedBucket = choices.at(-1)!.bucket;
        for (const choice of choices) {
          draw -= choice.weight;
          if (draw < 0) { requestedBucket = choice.bucket; break; }
        }
        this.store.db.exec('SAVEPOINT pool_take');
        try {
          selected = this.store.take(botProfile, requestedBucket, request.gameId);
          check(performance.now() - start <= 80, 'POOL_DEADLINE');
          this.store.db.exec('RELEASE pool_take');
          reason = selected ? 'matched-pool' : 'pool-empty';
        } catch {
          this.store.db.exec('ROLLBACK TO pool_take; RELEASE pool_take');
          selected = null;
          reason = 'pool-unavailable';
        }
      }
      // No inference, external calls, or unbounded retry on the allocation path.
      const allocation: Allocation = {
        gameId: request.gameId, userId: request.userId, humanSeat: request.humanSeat, dealRound: 1,
        cards: selected ? physicalDeal(selected.record, request.humanSeat) : physicalDeal(randomDeal()),
        meta: {
          source: selected ? 'pool' : 'shuffle', reason, challenge: state.challenge, profile: botProfile,
          requestedBucket, actualBucket: selected?.record.bucketByProfile[botProfile] ?? null,
          candidateId: selected?.record.candidateId ?? null, poolVersion: selected?.poolVersion ?? null,
          rulesVersion: 3, policyBundleHash: POLICY_HASH, controllerVersion: CONTROLLER_VERSION, eligible,
        },
      };
      this.store.db.prepare('INSERT INTO games(id,owner,request_hash,allocation) VALUES(?,?,?,?)')
        .run(request.gameId, request.userId, requestHash, JSON.stringify(allocation));
      if (eligible) this.saveState(request.userId, state);
      return allocation;
    });
  }
  policies(gameId: string, landlord: Seat) {
    identifier(gameId); seat(landlord);
    return this.store.transaction(() => {
      const row = this.store.db.prepare('SELECT allocation,landlord,policies,result_hash FROM games WHERE id=?').get(gameId);
      check(row, 'GAME_NOT_FOUND', 404);
      if (row.policies) {
        check(Number(row.landlord) === landlord, 'LANDLORD_CONFLICT', 409);
        return JSON.parse(String(row.policies));
      }
      check(!row.result_hash, 'GAME_SETTLED', 409);
      const allocation: Allocation = JSON.parse(String(row.allocation));
      check(allocation.meta.eligible, 'INELIGIBLE_ROOM');
      const result = [0, 1, 2].map(s => {
        if (s === allocation.humanSeat) return 'human';
        if (allocation.humanSeat !== landlord && s !== landlord) return 'net';
        return this.random() < NET_PROBABILITY[allocation.meta.profile] ? 'net' : 'rules';
      });
      this.store.db.prepare('UPDATE games SET landlord=?,policies=? WHERE id=?').run(landlord, JSON.stringify(result), gameId);
      return result;
    });
  }
  settle(value: unknown) {
    object(value); identifier(value.gameId); identifier(value.userId); seat(value.landlordSeat); seat(value.winnerSeat);
    check(['completed', 'aborted', 'fault'].includes(String(value.status)) && typeof value.compatible === 'boolean', 'INVALID_RESULT');
    const dealRound = value.dealRound ?? 1;
    check(dealRound === 1 || dealRound === 2 || dealRound === 3, 'INVALID_DEAL_ROUND');
    const request: ResultRequest = {
      gameId: value.gameId, userId: value.userId, landlordSeat: value.landlordSeat, winnerSeat: value.winnerSeat,
      status: value.status as ResultRequest['status'], compatible: value.compatible, dealRound,
    };
    const hash = digest(request);
    return this.store.transaction(() => {
      const row = this.store.db.prepare('SELECT * FROM games WHERE id=?').get(request.gameId);
      check(row && row.owner === request.userId, 'GAME_NOT_FOUND', 404);
      if (row.result_hash) {
        check(row.result_hash === hash, 'RESULT_CONFLICT', 409);
        return JSON.parse(String(row.result));
      }
      check(row.landlord === null || Number(row.landlord) === request.landlordSeat, 'LANDLORD_CONFLICT', 409);
      const allocation: Allocation = JSON.parse(String(row.allocation));
      let state = this.state(request.userId);
      const included = request.status === 'completed' && request.compatible && allocation.meta.eligible
        && state.profile === allocation.meta.profile && state.version === allocation.meta.controllerVersion;
      const isLandlord = allocation.humanSeat === request.landlordSeat;
      const win = isLandlord ? request.winnerSeat === request.landlordSeat : request.winnerSeat !== request.landlordSeat;
      const actualSource = request.dealRound === 1 ? allocation.meta.source : 'shuffle';
      if (included) {
        state = observe(state, { gameId: request.gameId, role: isLandlord ? 'landlord' : 'farmer', win,
          dealRound: request.dealRound, dealSource: actualSource }, this.automatic, this.automaticProfiles);
        this.saveState(request.userId, state);
      }
      const result = { gameId: request.gameId, included, win, actualSource, dealRound: request.dealRound,
        challengeNext: state.challenge, profileNext: state.profile, cooldown: state.cooldown };
      this.store.db.prepare('UPDATE games SET landlord=?,result_hash=?,result=? WHERE id=?')
        .run(request.landlordSeat, hash, JSON.stringify(result), request.gameId);
      return result;
    });
  }
}
