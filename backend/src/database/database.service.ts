import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly pool: Pool;

  constructor() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString?.trim()) throw new Error('DATABASE_URL is required');
    this.pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 5_000,
      idleTimeoutMillis: 30_000,
      statement_timeout: 10_000,
    });
    this.pool.on('error', () => Logger.error('Idle PostgreSQL connection lost', 'DatabaseService'));
  }

  async onModuleInit(): Promise<void> {
    await this.withTransaction(async (client) => {
      // Serialize schema creation when multiple processes start on an empty database.
      await client.query("SELECT pg_advisory_xact_lock(hashtext('rongxia:auth-schema'))");
      await client.query(`
        CREATE TABLE IF NOT EXISTS users (
          id uuid PRIMARY KEY,
          username text NOT NULL,
          password_salt bytea NOT NULL CHECK (octet_length(password_salt) = 16),
          password_hash bytea NOT NULL CHECK (octet_length(password_hash) = 32),
          created_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS users_username_ci ON users (lower(username COLLATE "C"));
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
          user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          created_at timestamptz NOT NULL DEFAULT now(),
          expires_at timestamptz NOT NULL
        );
        CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id);
        CREATE INDEX IF NOT EXISTS sessions_expires_at ON sessions (expires_at);
      `);
    });
  }

  query<T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]): Promise<QueryResult<T>> {
    return this.pool.query<T>(sql, values);
  }

  async withTransaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    let discard = false;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        discard = true;
      }
      throw error;
    } finally {
      client.release(discard);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
