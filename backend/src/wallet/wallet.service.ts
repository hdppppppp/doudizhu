import { Injectable, OnModuleInit } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { User } from '../auth/auth.guard';
import { DatabaseService } from '../database/database.service';
import { coinDay, coinDeltas, coinMultiplier, openEconomy, requestBody, requestId, TIERS, walletError, type CoinGame, type Economy, type Settlement, type TierId } from './economy';
import { RECORDER_DAY, recorderSource, type RecorderSource } from './recorder';
import { FRAME_PRODUCTS, RECORDER_PRODUCTS, shopPurchase } from './shop';

type Wallet = { balance: string; reserved: string; version: string; recorder_rounds: string; recorder_expires_at: string;
  owned_frames: string[]; equipped_frame: string | null };
const MAX = Number.MAX_SAFE_INTEGER;

@Injectable()
export class WalletService implements OnModuleInit {
  constructor(private readonly db: DatabaseService) {}

  async onModuleInit() {
    await this.db.withTransaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('rongxia:wallet-migrations'))");
      await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
      if (!(await client.query("SELECT 1 FROM schema_migrations WHERE version = '001-bean-wallet'")).rowCount) await client.query(`
        CREATE TABLE wallets (
          user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
          balance bigint NOT NULL DEFAULT 0 CHECK (balance BETWEEN 0 AND 9007199254740991),
          reserved bigint NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= balance),
          version bigint NOT NULL DEFAULT 0
        );
        CREATE TABLE wallet_events (
          id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          event_key text NOT NULL UNIQUE, kind text NOT NULL, day text, metadata jsonb NOT NULL DEFAULT '{}',
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX wallet_events_user ON wallet_events(user_id, created_at DESC, id DESC);
        CREATE TABLE wallet_entries (
          event_id uuid NOT NULL REFERENCES wallet_events(id) ON DELETE CASCADE, account text NOT NULL,
          delta bigint NOT NULL, reserved_delta bigint NOT NULL DEFAULT 0, balance_after bigint,
          PRIMARY KEY (event_id, account)
        );
        CREATE TABLE wallet_requests (
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, request_id text NOT NULL,
          fingerprint text NOT NULL, result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (user_id, request_id)
        );
        CREATE TABLE coin_games (
          game_id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          room_id uuid NOT NULL, config jsonb NOT NULL, reserved bigint NOT NULL CHECK (reserved > 0),
          status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'settled', 'void')),
          result jsonb, created_at timestamptz NOT NULL DEFAULT now(), settled_at timestamptz
        );
        CREATE UNIQUE INDEX coin_games_one_active ON coin_games(user_id) WHERE status = 'active';
        CREATE INDEX coin_games_active_rooms ON coin_games(room_id) WHERE status = 'active';
        INSERT INTO schema_migrations(version) VALUES ('001-bean-wallet');
      `);
      if (!(await client.query("SELECT 1 FROM schema_migrations WHERE version='002-coin-recovery-scan'")).rowCount) await client.query(`
        ALTER TABLE coin_games ADD COLUMN last_scanned_at timestamptz;
        CREATE INDEX coin_games_scan ON coin_games(last_scanned_at ASC NULLS FIRST) WHERE status='active';
        INSERT INTO schema_migrations(version) VALUES ('002-coin-recovery-scan');
      `);
      if (!(await client.query("SELECT 1 FROM schema_migrations WHERE version='004-recorder-shop'")).rowCount) await client.query(`
        ALTER TABLE wallets ADD COLUMN recorder_rounds bigint NOT NULL DEFAULT 0 CHECK (recorder_rounds BETWEEN 0 AND 9007199254740991);
        ALTER TABLE wallets ADD COLUMN recorder_expires_at bigint NOT NULL DEFAULT 0 CHECK (recorder_expires_at BETWEEN 0 AND 8640000000000000);
        CREATE TABLE recorder_uses (
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          game_id text NOT NULL, source text NOT NULL CHECK (source IN ('day','round','none')),
          created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (user_id, game_id)
        );
        INSERT INTO schema_migrations(version) VALUES ('004-recorder-shop');
      `);
      if (!(await client.query("SELECT 1 FROM schema_migrations WHERE version='005-avatar-frames'")).rowCount) await client.query(`
        ALTER TABLE wallets ADD COLUMN owned_frames text[] NOT NULL DEFAULT '{}',
          ADD COLUMN equipped_frame text,
          ADD CONSTRAINT equipped_frame_owned CHECK (equipped_frame IS NULL OR equipped_frame = ANY(owned_frames));
        INSERT INTO schema_migrations(version) VALUES ('005-avatar-frames');
      `);
    });
  }

  private async lock(client: PoolClient, userId: string): Promise<Wallet> {
    const row = (await client.query<Wallet>('SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE', [userId])).rows[0];
    if (!row) walletError('WALLET_NOT_ACTIVE');
    return row;
  }

  async replay(client: PoolClient, userId: string, body: unknown, fingerprint: string) {
    const id = requestId(body);
    const row = (await client.query<{ fingerprint: string; result: unknown }>(
      'SELECT fingerprint, result FROM wallet_requests WHERE user_id = $1 AND request_id = $2', [userId, id])).rows[0];
    if (!row) return null;
    if (row.fingerprint !== fingerprint) walletError('REQUEST_CONFLICT');
    return { result: row.result };
  }

  async requestLock(client: PoolClient, userId: string, body: unknown) {
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))',['bean-request:' + userId,requestId(body)]);
  }

  async remember(client: PoolClient, userId: string, body: unknown, fingerprint: string, result: unknown) {
    await client.query('INSERT INTO wallet_requests(user_id, request_id, fingerprint, result) VALUES ($1,$2,$3,$4)',
      [userId, requestId(body), fingerprint, JSON.stringify(result)]);
  }

  private async event(client: PoolClient, userId: string, key: string, kind: string, delta: number, locked: number,
    system: string, metadata: unknown = {}, day: string | null = null) {
    const row = await this.lock(client, userId);
    const balance = Number(row.balance) + delta, reserved = Number(row.reserved) + locked;
    if (![balance, reserved].every(Number.isSafeInteger) || balance > MAX-reserved) walletError('WALLET_LIMIT');
    if (balance < 0 || reserved < 0 || reserved > balance) walletError('INSUFFICIENT_BEANS');
    const id = randomUUID();
    await client.query('INSERT INTO wallet_events(id,user_id,event_key,kind,day,metadata) VALUES ($1,$2,$3,$4,$5,$6)',
      [id, userId, key, kind, day, JSON.stringify(metadata)]);
    await client.query('UPDATE wallets SET balance=$2,reserved=$3,version=version+1 WHERE user_id=$1', [userId,balance,reserved]);
    await client.query('INSERT INTO wallet_entries(event_id,account,delta,reserved_delta,balance_after) VALUES ($1,$2,$3,$4,$5)',
      [id,userId,delta,locked,balance]);
    if (delta) await client.query('INSERT INTO wallet_entries(event_id,account,delta) VALUES ($1,$2,$3)', [id,system,-delta]);
    await client.query("SELECT pg_notify('rongxia_live', $1)", ['wallet:' + userId]);
    return balance;
  }

  async snapshot(client: PoolClient, userId: string, now = Date.now()) {
    const row = (await client.query<Wallet>('SELECT * FROM wallets WHERE user_id=$1 FOR SHARE', [userId])).rows[0];
    if (!row) walletError('WALLET_NOT_ACTIVE');
    const day = coinDay(now);
    const grants = (await client.query<{ kind: string; count: string }>(
      "SELECT kind,count(*)::text AS count FROM wallet_events WHERE user_id=$1 AND day=$2 AND kind IN ('daily','relief') GROUP BY kind", [userId,day])).rows;
    const daily = grants.some(x => x.kind === 'daily');
    const reliefUsed = Number(grants.find(x => x.kind === 'relief')?.count ?? 0);
    const active = (await client.query("SELECT 1 FROM coin_games WHERE user_id=$1 AND status='active'", [userId])).rowCount! > 0;
    const balance = Number(row.balance), reserved = Number(row.reserved);
    return { currency: 'bean', balance, reserved, available: balance-reserved, version: Number(row.version),
      serverTime: now, day, dailyAvailable: !daily, dailyAmount: 2000, reliefUsed, reliefLimit: 2,
      reliefAvailable: balance < 2000 && !active && reliefUsed < 2, reliefTarget: 3000, activeGame: active, tiers: Object.values(TIERS),
      avatarFrames: { products: FRAME_PRODUCTS, owned: row.owned_frames, equipped: row.equipped_frame },
      recorder: { rounds: Number(row.recorder_rounds), expiresAt: Number(row.recorder_expires_at),
        dayActive: Number(row.recorder_expires_at) > now }, products: RECORDER_PRODUCTS };
  }

  purchase(user: User, body: unknown) {
    const { product, quantity, cost } = shopPurchase(body);
    return this.db.withTransaction(async client => {
      await this.requestLock(client,user.id,body);
      const row = await this.lock(client,user.id);
      const fingerprint = 'purchase:' + product.id + ':' + quantity;
      const replay = await this.replay(client,user.id,body,fingerprint);
      if (replay) return replay.result;
      if (product.unit === 'frame' && row.owned_frames.includes(product.id)) walletError('FRAME_ALREADY_OWNED');
      if (Number(row.balance)-Number(row.reserved) < cost) walletError('INSUFFICIENT_BEANS');
      const now = Date.now();
      const rounds = Number(row.recorder_rounds) + (product.unit === 'round' ? quantity : 0);
      const expiresAt = product.unit === 'day' ? Math.max(now,Number(row.recorder_expires_at)) + quantity * RECORDER_DAY
        : Number(row.recorder_expires_at);
      if (!Number.isSafeInteger(rounds) || !Number.isSafeInteger(expiresAt) || expiresAt > 8640000000000000) walletError('INVENTORY_LIMIT');
      await this.event(client,user.id,'purchase:' + user.id + ':' + requestId(body),'purchase',-cost,0,'system:shop',
        { productId: product.id, quantity, unitPrice: product.price });
      if (product.unit === 'frame') {
        await client.query('UPDATE wallets SET owned_frames=array_append(owned_frames,$2),equipped_frame=$2 WHERE user_id=$1',
          [user.id, product.id]);
      } else {
        await client.query('UPDATE wallets SET recorder_rounds=$2,recorder_expires_at=$3 WHERE user_id=$1',[user.id,rounds,expiresAt]);
      }
      const result = await this.snapshot(client,user.id,now);
      await this.remember(client,user.id,body,fingerprint,result);
      return result;
    });
  }

  equipFrame(user: User, body: unknown) {
    const input = requestBody(body);
    const id = input.productId;
    if (Object.keys(input).length !== 1 || (id !== null && typeof id !== 'string')) walletError('BAD_REQUEST',400);
    return this.db.withTransaction(async client => {
      const wallet = await this.lock(client,user.id);
      if (id !== null && !wallet.owned_frames.includes(id)) walletError('FRAME_NOT_OWNED');
      if (wallet.equipped_frame !== id) {
        await client.query('UPDATE wallets SET equipped_frame=$2,version=version+1 WHERE user_id=$1',[user.id,id]);
        await client.query("SELECT pg_notify('rongxia_live', $1)", ['wallet:' + user.id]);
      }
      return this.snapshot(client,user.id);
    });
  }

  // Called in the same transaction that saves a new online game. This also
  // serializes offline starts and purchases for the same account across devices.
  async startRecorder(client: PoolClient, userId: string, gameId: string, now: number): Promise<RecorderSource> {
    const row = (await client.query<Wallet>('SELECT * FROM wallets WHERE user_id=$1 FOR UPDATE',[userId])).rows[0];
    const previous = (await client.query<{source: RecorderSource}>(
      'SELECT source FROM recorder_uses WHERE user_id=$1 AND game_id=$2',[userId,gameId])).rows[0];
    if (previous) return previous.source;
    const source = row ? recorderSource(Number(row.recorder_rounds),Number(row.recorder_expires_at),now) : 'none';
    const saved = await client.query<{source: RecorderSource}>(`INSERT INTO recorder_uses(user_id,game_id,source) VALUES($1,$2,$3)
      ON CONFLICT(user_id,game_id) DO NOTHING RETURNING source`,[userId,gameId,source]);
    if (!saved.rowCount) return (await client.query<{source: RecorderSource}>(
      'SELECT source FROM recorder_uses WHERE user_id=$1 AND game_id=$2',[userId,gameId])).rows[0].source;
    if (source === 'round') {
      await client.query('UPDATE wallets SET recorder_rounds=recorder_rounds-1,version=version+1 WHERE user_id=$1',[userId]);
      await client.query("SELECT pg_notify('rongxia_live', $1)",['wallet:' + userId]);
    }
    return source;
  }

  offlineRecorder(user: User, body: unknown) {
    // Namespace local game IDs so a client cannot claim an online game's
    // previous activation. requestId also bounds length and characters.
    const id = requestId(body);
    if (Object.keys(requestBody(body)).some(key => key !== 'requestId')) walletError('BAD_REQUEST',400);
    return this.db.withTransaction(async client => {
      await this.requestLock(client,user.id,body);
      const source = await this.startRecorder(client,user.id,'offline:' + id,Date.now());
      return { source, wallet: await this.snapshot(client,user.id) };
    });
  }

  get(user: User) { return this.db.withTransaction(client => this.snapshot(client,user.id)); }

  activate(user: User) {
    return this.db.withTransaction(async client => {
      await client.query('INSERT INTO wallets(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [user.id]);
      await this.lock(client,user.id);
      const exists = (await client.query('SELECT 1 FROM wallet_events WHERE event_key=$1', ['welcome:' + user.id])).rowCount;
      if (!exists) await this.event(client,user.id,'welcome:' + user.id,'welcome',10000,0,'system:rewards');
      return this.snapshot(client,user.id);
    });
  }

  claim(user: User, kind: 'daily' | 'relief', body: unknown, now = Date.now()) {
    requestId(body);
    return this.db.withTransaction(async client => {
      await this.requestLock(client,user.id,body);
      await this.lock(client,user.id);
      const fingerprint = 'claim:' + kind;
      const replay = await this.replay(client,user.id,body,fingerprint);
      if (replay) return replay.result;
      const wallet = await this.snapshot(client,user.id,now);
      if (kind === 'daily' && !wallet.dailyAvailable) walletError('DAILY_ALREADY_CLAIMED');
      if (kind === 'relief' && !wallet.reliefAvailable) walletError(wallet.reliefUsed >= 2 ? 'RELIEF_EXHAUSTED' : 'RELIEF_NOT_ELIGIBLE');
      const amount = kind === 'daily' ? 2000 : 3000-wallet.balance;
      const suffix = kind === 'daily' ? '' : ':' + (wallet.reliefUsed+1);
      await this.event(client,user.id,kind + ':' + user.id + ':' + wallet.day + suffix,kind,amount,0,'system:rewards',{},wallet.day);
      const result = await this.snapshot(client,user.id,now);
      await this.remember(client,user.id,body,fingerprint,result);
      return result;
    });
  }

  async open(client: PoolClient, userId: string, roomId: string, gameId: string, tierId: TierId): Promise<Economy> {
    const wallet = await this.lock(client,userId), tier = TIERS[tierId];
    if (Number(wallet.balance) < tier.entryMinimum) walletError('INSUFFICIENT_BEANS');
    if ((await client.query("SELECT 1 FROM coin_games WHERE user_id=$1 AND status='active'",[userId])).rowCount) walletError('COIN_GAME_ACTIVE');
    const economy = openEconomy(tierId, userId, Number(wallet.balance));
    if (Number(wallet.balance) - Number(wallet.reserved) < economy.reservedAmount) walletError('INSUFFICIENT_BEANS');
    await client.query('INSERT INTO coin_games(game_id,user_id,room_id,config,reserved) VALUES ($1,$2,$3,$4,$5)',
      [gameId,userId,roomId,economy,economy.reservedAmount]);
    await this.event(client,userId,'reserve:' + gameId,'reserve',0,economy.reservedAmount,'system:bot',{ gameId,tierId });
    return economy;
  }

  async settle(client: PoolClient, game: CoinGame, now = Date.now()) {
    const economy = game.economy;
    if (!economy || economy.settlement || game.phase !== 'settled') return;
    await this.lock(client,economy.ownerId);
    const row = (await client.query<{ status: string; result: Settlement }>('SELECT status,result FROM coin_games WHERE game_id=$1', [game.gameId])).rows[0];
    if (!row) walletError('COIN_GAME_MISSING');
    if (row.status !== 'active') { economy.settlement = row.result; return; }
    if (game.landlord === null || game.winner === null) walletError('INVALID_COIN_SETTLEMENT');
    const deltas = coinDeltas(economy, game.multiplier, game.landlord, game.winner);
    const delta = deltas[0];
    if (!Number.isSafeInteger(delta) || Math.abs(delta) > economy.reservedAmount) walletError('INVALID_COIN_SETTLEMENT');
    const balanceAfter = await this.event(client,economy.ownerId,'settle:' + game.gameId,'normal',delta,-economy.reservedAmount,
      'system:bot',{ gameId:game.gameId,tierId:economy.tierId });
    const result: Settlement = { settlementId: game.gameId,reason:'normal',delta,deltas,balanceAfter,rawMultiplier:game.multiplier,
      effectiveMultiplier: coinMultiplier(economy,game.multiplier),at:now };
    await client.query("UPDATE coin_games SET status='settled',result=$2,settled_at=now() WHERE game_id=$1",[game.gameId,result]);
    economy.settlement = result;
  }

  async voidOrphan(client: PoolClient, gameId: string) {
    const row = (await client.query<{ user_id:string; config:Economy; status:string }>('SELECT user_id,config,status FROM coin_games WHERE game_id=$1',[gameId])).rows[0];
    if (!row || row.status !== 'active') return;
    await this.lock(client,row.user_id);
    if (!(await client.query("SELECT 1 FROM coin_games WHERE game_id=$1 AND status='active'",[gameId])).rowCount) return;
    const balanceAfter = await this.event(client,row.user_id,'settle:' + gameId,'void',0,-row.config.reservedAmount,'system:bot',{gameId});
    const result: Settlement = {settlementId:gameId,reason:'void',delta:0,balanceAfter,rawMultiplier:0,effectiveMultiplier:0,at:Date.now()};
    await client.query("UPDATE coin_games SET status='void',result=$2,settled_at=now() WHERE game_id=$1",[gameId,result]);
  }

  async entries(user: User, cursor?: string) {
    let before: { at: string; id: string } | null = null;
    if (cursor) {
      try {
        if (typeof cursor !== 'string' || cursor.length > 512) throw new Error();
        before = JSON.parse(Buffer.from(cursor,'base64url').toString());
        if (!before || typeof before.at !== 'string' || !Number.isFinite(Date.parse(before.at)) ||
          !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(before.id)) throw new Error();
      } catch { walletError('BAD_REQUEST',400); }
    }
    const rows = (await this.db.query<{ id:string; kind:string; at:Date; cursorAt:string; delta:string; reservedDelta:string; balanceAfter:string; metadata:unknown }>(`
      SELECT e.id,e.kind,e.created_at AS at,e.created_at::text AS "cursorAt",n.delta,n.reserved_delta AS "reservedDelta",n.balance_after AS "balanceAfter",e.metadata
      FROM wallet_events e JOIN wallet_entries n ON n.event_id=e.id AND n.account=e.user_id::text
      WHERE e.user_id=$1 AND ($2::timestamptz IS NULL OR (e.created_at,e.id)<($2::timestamptz,$3::uuid))
      ORDER BY e.created_at DESC,e.id DESC LIMIT 31`,[user.id,before?.at ?? null,before?.id ?? null])).rows;
    const items = rows.slice(0,30).map(({cursorAt:_,...r}) => ({...r,delta:Number(r.delta),reservedDelta:Number(r.reservedDelta),balanceAfter:Number(r.balanceAfter)}));
    const last = rows[Math.min(rows.length,30)-1];
    return { items, nextCursor: rows.length > 30 && last ? Buffer.from(JSON.stringify({at:last.cursorAt,id:last.id})).toString('base64url') : null };
  }
}
