import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import { AuthLimits } from './auth-limits';

export interface User {
  id: string;
  username: string;
}

export interface Session {
  user: User;
  expiresAt: Date;
  tokenHash: Buffer;
}

interface Credentials {
  username: string;
  password: string;
}

interface Account extends User {
  password_hash: Buffer;
  password_salt: Buffer;
}

function credentials(body: unknown): Credentials {
  const input = body as Partial<Credentials> | null;
  const username = typeof input?.username === 'string' ? input.username.trim() : '';
  if (!/^[\p{Script=Han}a-zA-Z0-9_]{3,20}$/u.test(username)) {
    throw new HttpException({ error: 'INVALID_USERNAME' }, HttpStatus.BAD_REQUEST);
  }
  const password = input?.password;
  // Preserve whitespace in passwords. Reject lone UTF-16 surrogates rather
  // than allowing different strings to encode to the same replacement bytes.
  if (typeof password !== 'string' || !password.trim() || !/^[^\uD800-\uDFFF]{8,128}$/u.test(password)) {
    throw new HttpException({ error: 'INVALID_PASSWORD' }, HttpStatus.BAD_REQUEST);
  }
  return { username, password };
}

function passwordHash(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const options = { N: 1 << 15, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
    scrypt(password, salt, 32, options, (error, result) => (error ? reject(error) : resolve(result)));
  });
}

function tokenHash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

function loginRequired(): never {
  throw new HttpException({ error: 'LOGIN_REQUIRED' }, HttpStatus.UNAUTHORIZED);
}

@Injectable()
export class AuthService {
  private readonly limits = new AuthLimits();
  private readonly dummy = { password_salt: randomBytes(16), password_hash: randomBytes(32) };

  constructor(private readonly db: DatabaseService) {}

  async register(body: unknown, ip: string) {
    const { username, password } = credentials(body);
    return this.limits.run(ip, username, async () => {
      const salt = randomBytes(16);
      const hash = await passwordHash(password, salt);
      return this.db.withTransaction(async (client) => {
        const result = await client.query<User>(
          `INSERT INTO users(id, username, password_salt, password_hash)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id, username`,
          [randomUUID(), username, salt, hash],
        );
        const user = result.rows[0];
        if (!user) throw new HttpException({ error: 'USERNAME_TAKEN' }, HttpStatus.CONFLICT);
        return this.issueSession(client, user);
      });
    });
  }

  async login(body: unknown, ip: string) {
    const { username, password } = credentials(body);
    return this.limits.run(ip, username, async () => {
      const result = await this.db.query<Account>(
        `SELECT id, username, password_salt, password_hash FROM users
         WHERE lower(username COLLATE "C") = $1`,
        [username.toLowerCase()],
      );
      const user = result.rows[0];
      // Unknown usernames take the same password verification path.
      const record = user ?? this.dummy;
      const hash = await passwordHash(password, record.password_salt);
      if (!timingSafeEqual(hash, record.password_hash) || !user) {
        throw new HttpException({ error: 'INVALID_CREDENTIALS' }, HttpStatus.UNAUTHORIZED);
      }
      return this.db.withTransaction((client) =>
        this.issueSession(client, { id: user.id, username: user.username }),
      );
    });
  }

  private async issueSession(client: PoolClient, user: User) {
    const token = randomBytes(32).toString('base64url');
    // Bound cleanup work for any one request, including after a long downtime.
    await client.query(`
      DELETE FROM sessions WHERE token_hash IN (
        SELECT token_hash FROM sessions WHERE expires_at <= now()
        ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED
      )
    `);
    const result = await client.query<{ expires_at: Date }>(
      `INSERT INTO sessions (token_hash, user_id, expires_at)
       VALUES ($1, $2, now() + interval '720 hours') RETURNING expires_at`,
      [tokenHash(token), user.id],
    );
    return { token, user, expiresAt: result.rows[0]!.expires_at };
  }

  async authenticate(authorization?: string): Promise<Session> {
    const token = /^Bearer ([a-zA-Z0-9_-]{43})$/i.exec(authorization ?? '')?.[1];
    if (!token) loginRequired();
    const hash = tokenHash(token);
    const result = await this.db.query<User & { expires_at: Date }>(
      `SELECT u.id, u.username, s.expires_at FROM sessions s JOIN users u ON s.user_id = u.id
       WHERE s.token_hash = $1 AND s.expires_at > now()`,
      [hash],
    );
    const row = result.rows[0];
    if (!row) loginRequired();
    return { user: { id: row.id, username: row.username }, expiresAt: row.expires_at, tokenHash: hash };
  }

  async logout(session: Session) {
    await this.db.withTransaction(async client => {
      await client.query('DELETE FROM sessions WHERE token_hash = $1', [session.tokenHash]);
      await client.query("SELECT pg_notify('rongxia_live', $1)", ['session:' + session.tokenHash.toString('hex')]);
    });
    return { ok: true };
  }
}
