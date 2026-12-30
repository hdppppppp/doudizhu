import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { User } from '../auth/auth.guard';
import { DatabaseService } from '../database/database.service';
import { AiService } from '../ai/ai.service';
import { change, fail, newRoom, project, type Room, type Seat, seatOf } from './room';
import { WalletService } from '../wallet/wallet.service';
import { saveHistory } from './history';
import { chooseTier, forfeitLoss, requestBody, type TierId } from '../wallet/economy';

type StoredRoom = Omit<Room, 'seats'>;
type Lookup = { id: string } | { code: string } | { userId: string };

@Injectable()
export class RoomsService implements OnApplicationBootstrap, OnModuleDestroy {
  private sweepTimer?: NodeJS.Timeout;
  private sweeping = false;
  constructor(private readonly db: DatabaseService, private readonly wallets: WalletService, private readonly ai: AiService) {}

  async onApplicationBootstrap() {
    // Users already exist after DatabaseService.onModuleInit.
    await this.db.withTransaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('rongxia:rooms-schema'))");
      await client.query(`
        CREATE TABLE IF NOT EXISTS rooms (
          id uuid PRIMARY KEY,
          code text NOT NULL UNIQUE CHECK (code ~ '^[0-9]{6}$'),
          game jsonb
        );
        ALTER TABLE rooms ADD COLUMN IF NOT EXISTS pending jsonb;
        ALTER TABLE rooms ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 0;
        CREATE TABLE IF NOT EXISTS room_seats (
          room_id uuid NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
          position smallint NOT NULL CHECK (position BETWEEN 0 AND 2),
          user_id uuid UNIQUE REFERENCES users(id),
          ready boolean NOT NULL,
          PRIMARY KEY (room_id, position)
        );
        CREATE TABLE IF NOT EXISTS match_history (
          id bigserial UNIQUE NOT NULL,
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          game_id uuid NOT NULL,
          mode text NOT NULL CHECK (mode IN ('quick', 'friends')),
          score integer NOT NULL,
          record jsonb NOT NULL,
          PRIMARY KEY (user_id, game_id)
        );
        CREATE INDEX IF NOT EXISTS match_history_user_mode_id ON match_history (user_id, mode, id DESC);
        CREATE TABLE IF NOT EXISTS ai_result_outbox (
          game_id uuid PRIMARY KEY, body jsonb NOT NULL, attempts integer NOT NULL DEFAULT 0,
          next_attempt_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz
        );
        CREATE INDEX IF NOT EXISTS ai_result_pending ON ai_result_outbox(next_attempt_at) WHERE delivered_at IS NULL;
      `);
      if (!(await client.query("SELECT 1 FROM schema_migrations WHERE version = '003-match-replays'")).rowCount) {
        await client.query(`
          ALTER TABLE match_history ADD COLUMN IF NOT EXISTS replay jsonb;
          INSERT INTO schema_migrations(version) VALUES ('003-match-replays');
        `);
      }
    });
    this.ai.start();
    this.sweepTimer = setInterval(() => {
      void this.sweep().catch(() => Logger.warn('Coin game recovery failed; retrying next interval', 'RoomsService'));
    }, 30_000);
    this.sweepTimer.unref();
  }

  onModuleDestroy() { clearInterval(this.sweepTimer); }

  async sweep() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const rows = (await this.db.query<{ room_id: string; game_id: string }>(
        "SELECT room_id,game_id FROM coin_games WHERE status='active' ORDER BY last_scanned_at ASC NULLS FIRST,created_at LIMIT 100")).rows;
      for (const row of rows) await this.db.withTransaction(async client => {
        const room = await this.load(client,{id:row.room_id});
        if (room?.game?.gameId === row.game_id && room.game.economy) await this.progress(client,room,Date.now());
        else await this.wallets.voidOrphan(client,row.game_id);
        await client.query('UPDATE coin_games SET last_scanned_at=now() WHERE game_id=$1',[row.game_id]);
      });
    } finally { this.sweeping = false; }
  }

  private compatible(room: Room, user: User, supported: boolean) {
    if (room.game?.economy && seatOf(room,user) >= 0 && !supported) fail('CLIENT_UPDATE_REQUIRED');
  }

  private async present(client: PoolClient, room: Room, user: User, now: number) {
    return { ...project(room,user,now), wallet: room.game?.economy?.ownerId === user.id
      ? await this.wallets.snapshot(client,user.id,now) : null };
  }

  private async startRecorders(client: PoolClient, room: Room, now: number) {
    const game = room.game;
    if (!game?.props) return;
    const humans = room.seats.map((seat,index) => ({ ...seat,index })).filter(seat => seat.userId)
      .sort((a,b) => a.userId!.localeCompare(b.userId!));
    for (const seat of humans) {
      const source = await this.wallets.startRecorder(client,seat.userId!,game.gameId,now);
      Object.assign(game.props[seat.index], { recorder: 0, recorderActive: source !== 'none', recorderSource: source });
    }
  }

  private async progress(client: PoolClient, room: Room, now: number) {
    const game = room.game;
    if (!game) return;
    const version = game.version, settled = !!game.economy?.settlement;
    await this.ai.progress(game,now);
    await this.wallets.settle(client,game,'normal',now);
    await saveHistory(client,room,game);
    await this.ai.queue(client,game);
    if (version !== game.version || settled !== !!game.economy?.settlement) {
      room.revision = (room.revision ?? 0)+1;
      await client.query('UPDATE rooms SET game=$2,revision=$3 WHERE id=$1',[room.id,game,room.revision]);
      await this.notify(client,room.id);
    }
  }

  // Lock one room, then read its lineup. A concurrent join, bot move or game
  // command can only take effect before or after this entire transaction.
  private async load(client: PoolClient, lookup: Lookup): Promise<Room | null> {
    const [where, value] = 'id' in lookup ? ['id = $1', lookup.id] :
      'code' in lookup ? ['code = $1', lookup.code] :
        ['id = (SELECT room_id FROM room_seats WHERE user_id = $1)', lookup.userId];
    const row = await client.query<StoredRoom>(
      'SELECT id, code, game, pending, revision FROM rooms WHERE ' + where + ' FOR UPDATE', [value]);
    if (!row.rows[0]) return null;
    const { rows: seats } = await client.query<Seat>(`
      SELECT s.user_id AS "userId", u.username, s.ready
      FROM room_seats s LEFT JOIN users u ON u.id = s.user_id
      WHERE s.room_id = $1 ORDER BY s.position`, [row.rows[0].id]);
    if ('userId' in lookup && !seats.some(s => s.userId === lookup.userId)) return null;
    return { ...row.rows[0], seats };
  }

  private async saveSeats(client: PoolClient, room: Room) {
    await client.query('DELETE FROM room_seats WHERE room_id = $1', [room.id]);
    for (const [position, seat] of room.seats.entries()) {
      await client.query(
        'INSERT INTO room_seats (room_id, position, user_id, ready) VALUES ($1, $2, $3, $4)',
        [room.id, position, seat.userId, seat.ready],
      );
    }
  }

  private async notify(client: PoolClient, id: string) {
    // PostgreSQL delivers only after COMMIT, including to other service instances.
    await client.query("SELECT pg_notify('rongxia_live', $1)", ['room:' + id]);
  }

  async realtime(id: string) {
    return this.db.withTransaction(async client => {
      const room = await this.load(client, { id });
      if (!room) return { views: new Map<string, ReturnType<typeof project>>(), deadline: null };
      const now = Date.now();
      await this.progress(client,room,now);
      const views = new Map<string, Awaited<ReturnType<RoomsService['present']>>>();
      for (const seat of room.seats) if (seat.userId) {
        views.set(seat.userId, await this.present(client,room, { id: seat.userId, username: seat.username! }, now));
      }
      // Use the internal earliest deadline: the public double-phase countdown
      // is the latest human deadline and would delay computer decisions.
      return { views, deadline: room.game && room.game.phase !== 'settled' ? room.game.deadline : null };
    });
  }

  private async snapshot(client: PoolClient, room: Room, user: User) {
    const now = Date.now();
    if (room.game && seatOf(room,user) >= 0) await this.progress(client,room,now);
    return this.present(client,room,user,now);
  }

  create(user: User, quick = false, body?: unknown, supported = false) {
    const coin = quick && !!body && typeof body === 'object' && 'economyVersion' in body;
    if (coin && !supported) fail('CLIENT_UPDATE_REQUIRED');
    const tier: TierId | null = coin ? chooseTier(body) : null;
    const fingerprint = 'quick:' + tier;
    return this.db.withTransaction(async (client) => {
      if (coin) await this.wallets.requestLock(client,user.id,body);
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
      if (coin) {
        const replay = await this.wallets.replay(client,user.id,body,fingerprint);
        if (replay) return replay.result as Awaited<ReturnType<RoomsService['present']>>;
      }
      const active = await this.load(client, { userId: user.id });
      if (active) {
        this.compatible(active,user,supported);
        if (seatOf(active, user) !== 0 || !!active.game?.quick !== quick) fail('ALREADY_SEATED');
        const response = await this.snapshot(client, active, user);
        if (coin) await this.wallets.remember(client,user.id,body,fingerprint,response);
        return response;
      }
      if (quick && supported && !coin) fail('INVALID_COIN_TIER',400);
      for (let attempt = 0; attempt < 32; attempt++) {
        const code = randomInt(1_000_000).toString().padStart(6, '0');
        const id = randomUUID();
        const now = Date.now();
        const room = newRoom(id, code, user, quick, now);
        const result = await client.query(
          'INSERT INTO rooms(id, code, game) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING', [id, code, room.game]);
        if (result.rowCount) {
          if (tier && room.game) {
            room.game.economy = await this.wallets.open(client,user.id,id,room.game.gameId,tier);
            await client.query('UPDATE rooms SET game=$2 WHERE id=$1',[id,room.game]);
          }
          await this.ai.prepare(room,Date.now());
          await this.startRecorders(client,room,Date.now());
          if (room.game) await client.query('UPDATE rooms SET game=$2 WHERE id=$1',[id,room.game]);
          await this.saveSeats(client, room);
          await this.notify(client, id);
          const response = await this.present(client,room,user,now);
          if (coin) await this.wallets.remember(client,user.id,body,fingerprint,response);
          return response;
        }
      }
      return fail('LOBBY_FULL', 503);
    });
  }

  read(user: User, code?: string, supported = false) {
    if (code !== undefined && !/^\d{6}$/.test(code)) fail('ROOM_NOT_FOUND', 404);
    return this.db.withTransaction(async (client) => {
      const room = await this.load(client, code ? { code } : { userId: user.id });
      if (!room) fail('ROOM_NOT_FOUND', 404);
      this.compatible(room,user,supported);
      return this.snapshot(client, room, user);
    });
  }

  history(user: User, mode: string = 'quick', before?: string) {
    if (mode !== 'quick' && mode !== 'friends') fail('INVALID_HISTORY_QUERY', 400);
    if (before !== undefined && (typeof before !== 'string' || !/^[1-9][0-9]{0,18}$/.test(before) || BigInt(before) > 9223372036854775807n)) {
      fail('INVALID_HISTORY_QUERY', 400);
    }
    return this.db.withTransaction(async client => {
      const { rows } = await client.query<{ id: string; record: Record<string, unknown> }>(`
        SELECT id, record FROM match_history
        WHERE user_id = $1 AND mode = $2 AND ($3::bigint IS NULL OR id < $3)
        ORDER BY id DESC LIMIT 6`, [user.id, mode, before ?? null]);
      const { rows: [summary] } = await client.query<{ total: number; wins: number; score: number; coinGames: number; beans: number }>(`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE score > 0)::int AS wins,
          coalesce(sum(score), 0)::float8 AS score,
          count(*) FILTER (WHERE record ? 'economy')::int AS "coinGames",
          coalesce(sum((record->'economy'->>'delta')::bigint), 0)::float8 AS beans
        FROM match_history WHERE user_id = $1 AND mode = $2`, [user.id, mode]);
      const { coinGames, beans, ...points } = summary;
      return {
        records: rows.slice(0, 5).map(row => ({ ...row.record, id: row.id })),
        next: rows.length > 5 ? rows[4].id : null,
        summary: coinGames ? { ...points, coinGames, beans } : points,
      };
    });
  }

  async replay(user: User, gameId: string) {
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(gameId)) fail('REPLAY_NOT_FOUND', 404);
    const row = (await this.db.query<{ record: Record<string, unknown>; replay: unknown }>(
      'SELECT record, replay FROM match_history WHERE user_id = $1 AND game_id = $2', [user.id, gameId])).rows[0];
    if (!row?.replay) fail('REPLAY_NOT_FOUND', 404);
    return { record: row.record, replay: row.replay };
  }

  command(user: User, id: string, action: string, body: unknown, supported = false) {
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id)) fail('ROOM_NOT_FOUND', 404);
    const tracked = (action === 'next' || action === 'leave') && !!body && typeof body === 'object' && 'requestId' in body;
    const parameters = body && typeof body === 'object' ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'requestId').sort(([a],[b])=>a.localeCompare(b))) : body;
    const fingerprint = action + ':' + id + ':' + JSON.stringify(parameters);
    return this.db.withTransaction(async (client) => {
      if (tracked) await this.wallets.requestLock(client,user.id,body);
      if (tracked) {
        const replay = await this.wallets.replay(client,user.id,body,fingerprint);
        if (replay) { if (!supported) fail('CLIENT_UPDATE_REQUIRED'); return replay.result as Awaited<ReturnType<RoomsService['present']>>; }
      }
      if (action === 'join') {
        // A user may be seated at only one table, even across two devices.
        await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
        const existing = await client.query('SELECT room_id FROM room_seats WHERE user_id = $1', [user.id]);
        if (existing.rows[0] && existing.rows[0].room_id !== id) fail('ALREADY_SEATED');
      }
      const room = await this.load(client, { id });
      if (!room) {
        if (tracked) {
          const replay = await this.wallets.replay(client,user.id,body,fingerprint);
          if (replay) { if (!supported) fail('CLIENT_UPDATE_REQUIRED'); return replay.result as Awaited<ReturnType<RoomsService['present']>>; }
        }
        fail('ROOM_NOT_FOUND', 404);
      }
      this.compatible(room,user,supported);
      if (tracked) {
        const replay = await this.wallets.replay(client,user.id,body,fingerprint);
        if (replay) return replay.result as Awaited<ReturnType<RoomsService['present']>>;
      }
      const now = Date.now();
      if (seatOf(room,user) >= 0) await this.progress(client,room,now);
      const oldSeats = JSON.stringify(room.seats);
      const gameId = room.game?.gameId;
      const version = room.game?.version;
      const pending = room.pending;
      const previousGame = room.game;
      const previousLineup = { code: room.code, seats: room.seats.map(s => ({ ...s })) };
      const coinGame = room.game?.economy ? room.game : null;
      if (coinGame && (action === 'next' || action === 'leave') && !tracked) fail('BAD_REQUEST',400);
      if (coinGame && action === 'leave') {
        if (seatOf(room,user) !== 0) fail('NOT_SEATED',403);
        const input = requestBody(body);
        if (input.gameId !== coinGame.gameId || !Number.isInteger(input.version) || (input.version as number) < 1 ||
          (input.version as number) > coinGame.version) fail('STALE_GAME');
        if (coinGame.phase !== 'settled') {
          if (typeof input.confirmLoss !== 'number' || !Number.isSafeInteger(input.confirmLoss) ||
            input.confirmLoss < forfeitLoss(coinGame) || input.confirmLoss > coinGame.economy!.reservedAmount) fail('FORFEIT_QUOTE_CHANGED');
          await this.wallets.settle(client,coinGame,'forfeit',now);
        }
      }
      const upgrading = action === 'next' && room.game?.quick && !!body && typeof body === 'object' && 'economyVersion' in body;
      if ((coinGame && action === 'next') || upgrading) {
        if (!supported) fail('CLIENT_UPDATE_REQUIRED');
        chooseTier(body);
      }
      change(room, user, action, body, now);
      if (upgrading && room.game) room.game.economy = await this.wallets.open(client,user.id,id,room.game.gameId,chooseTier(body));
      if (room.game?.gameId !== gameId) {
        await this.ai.prepare(room,Date.now());
        await this.startRecorders(client,room,Date.now());
      }
      if (room.game) await this.wallets.settle(client,room.game,'normal',now);
      await saveHistory(client,previousLineup,previousGame);
      if (room.game !== previousGame) await saveHistory(client,room,room.game);
      await this.ai.queue(client,previousGame,room.game?.gameId !== gameId);
      if (room.game !== previousGame) await this.ai.queue(client,room.game);
      const changed = JSON.stringify(room.seats) !== oldSeats || gameId !== room.game?.gameId ||
        version !== room.game?.version || pending !== room.pending;
      if (changed) room.revision = (room.revision ?? 0) + 1;
      if (!room.seats.length) {
        await client.query('DELETE FROM rooms WHERE id = $1', [id]);
      } else {
        if (changed) await client.query('UPDATE rooms SET revision = $2 WHERE id = $1', [id, room.revision]);
        if (JSON.stringify(room.seats) !== oldSeats) await this.saveSeats(client, room);
        if (gameId !== room.game?.gameId || version !== room.game?.version || pending !== room.pending) {
          await client.query('UPDATE rooms SET game = $2, pending = $3 WHERE id = $1', [id, room.game, room.pending]);
        }
      }
      if (changed) await this.notify(client, id);
      const response = await this.present(client,room,user,now);
      if (tracked) await this.wallets.remember(client,user.id,body,fingerprint,response);
      return response;
    });
  }
}
