import { Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { randomInt, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { User } from '../auth/auth.guard';
import { DatabaseService } from '../database/database.service';
import { advance } from '../game';
import { change, fail, newRoom, project, type Room, type Seat, seatOf } from './room';
import { saveHistory } from './history';

type StoredRoom = Omit<Room, 'seats'>;
type Lookup = { id: string } | { code: string } | { userId: string };

@Injectable()
export class RoomsService implements OnApplicationBootstrap {
  constructor(private readonly db: DatabaseService) {}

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
      `);
    });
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
      if (room.game) {
        const version = room.game.version;
        advance(room.game, now);
        await saveHistory(client, room, room.game);
        if (version !== room.game.version) {
          room.revision = (room.revision ?? 0) + 1;
          await client.query('UPDATE rooms SET game = $2, revision = $3 WHERE id = $1', [id, room.game, room.revision]);
        }
      }
      const views = new Map<string, ReturnType<typeof project>>();
      for (const seat of room.seats) if (seat.userId) {
        views.set(seat.userId, project(room, { id: seat.userId, username: seat.username! }, now));
      }
      // Use the internal earliest deadline: the public double-phase countdown
      // is the latest human deadline and would delay computer decisions.
      return { views, deadline: room.game && room.game.phase !== 'settled' ? room.game.deadline : null };
    });
  }

  private async snapshot(client: PoolClient, room: Room, user: User) {
    const now = Date.now();
    if (room.game && seatOf(room, user) >= 0) {
      const version = room.game.version;
      advance(room.game, now);
      await saveHistory(client, room, room.game);
      if (version !== room.game.version) {
        room.revision = (room.revision ?? 0) + 1;
        await client.query('UPDATE rooms SET game = $2, revision = $3 WHERE id = $1', [room.id, room.game, room.revision]);
        await this.notify(client, room.id);
      }
    }
    return project(room, user, now);
  }

  create(user: User, quick = false) {
    return this.db.withTransaction(async (client) => {
      await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
      const active = await this.load(client, { userId: user.id });
      if (active) {
        if (seatOf(active, user) !== 0 || !!active.game?.quick !== quick) fail('ALREADY_SEATED');
        return this.snapshot(client, active, user);
      }
      for (let attempt = 0; attempt < 32; attempt++) {
        const code = randomInt(1_000_000).toString().padStart(6, '0');
        const id = randomUUID();
        const now = Date.now();
        const room = newRoom(id, code, user, quick, now);
        const result = await client.query(
          'INSERT INTO rooms(id, code, game) VALUES ($1, $2, $3) ON CONFLICT (code) DO NOTHING', [id, code, room.game]);
        if (result.rowCount) {
          await this.saveSeats(client, room);
          await this.notify(client, id);
          return project(room, user, now);
        }
      }
      return fail('LOBBY_FULL', 503);
    });
  }

  read(user: User, code?: string) {
    if (code !== undefined && !/^\d{6}$/.test(code)) fail('ROOM_NOT_FOUND', 404);
    return this.db.withTransaction(async (client) => {
      const room = await this.load(client, code ? { code } : { userId: user.id });
      if (!room) fail('ROOM_NOT_FOUND', 404);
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
      const { rows: [summary] } = await client.query<{ total: number; wins: number; score: number }>(`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE score > 0)::int AS wins,
          coalesce(sum(score), 0)::float8 AS score
        FROM match_history WHERE user_id = $1 AND mode = $2`, [user.id, mode]);
      return {
        records: rows.slice(0, 5).map(row => ({ ...row.record, id: row.id })),
        next: rows.length > 5 ? rows[4].id : null, summary,
      };
    });
  }

  command(user: User, id: string, action: string, body: unknown) {
    if (!/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(id)) fail('ROOM_NOT_FOUND', 404);
    return this.db.withTransaction(async (client) => {
      if (action === 'join') {
        // A user may be seated at only one table, even across two devices.
        await client.query('SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', [user.id]);
        const existing = await client.query('SELECT room_id FROM room_seats WHERE user_id = $1', [user.id]);
        if (existing.rows[0] && existing.rows[0].room_id !== id) fail('ALREADY_SEATED');
      }
      const room = await this.load(client, { id });
      if (!room) fail('ROOM_NOT_FOUND', 404);
      const now = Date.now();
      const oldSeats = JSON.stringify(room.seats);
      const gameId = room.game?.gameId;
      const version = room.game?.version;
      const pending = room.pending;
      // change() can settle an overdue game and replace or discard it in one
      // command. Keep its original reference and lineup until it is archived.
      const previousGame = room.game;
      const previousLineup = { code: room.code, seats: room.seats.map(s => ({ ...s })) };
      change(room, user, action, body, now);
      await saveHistory(client, previousLineup, previousGame);
      if (room.game !== previousGame) await saveHistory(client, room, room.game);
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
      return project(room, user, now);
    });
  }
}
