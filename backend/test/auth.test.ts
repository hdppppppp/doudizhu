import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { HttpException, type INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { AuthLimits } from '../src/auth/auth-limits';
import type { User } from '../src/auth/auth.guard';
import { DatabaseService } from '../src/database/database.service';

interface Issued {
  token: string;
  user: User;
  expiresAt: string;
}

let app: INestApplication;
const created: string[] = [];

async function start() {
  const server = await createApp();
  await server.listen(0, '127.0.0.1');
  return server;
}

before(async () => {
  app = await start();
});

after(async () => {
  if (!app) return;
  try {
    if (created.length) await app.get(DatabaseService).query('DELETE FROM users WHERE id = ANY($1::uuid[])', [created]);
  } finally {
    await app.close();
  }
});

async function call(path: 'register' | 'login' | 'me' | 'logout', body?: unknown, token?: string) {
  const response = await fetch(`${await app.getUrl()}/v1/auth/${path}`, {
    method: path === 'me' ? 'GET' : 'POST',
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await response.json() as unknown;
  if (path === 'register' && response.status === 201) created.push((data as Issued).user.id);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  return { status: response.status, data };
}

function issued(response: Awaited<ReturnType<typeof call>>, status: number) {
  assert.equal(response.status, status);
  const data = response.data as Issued;
  assert.deepEqual(Object.keys(data).sort(), ['expiresAt', 'token', 'user']);
  assert.deepEqual(Object.keys(data.user).sort(), ['id', 'username']);
  assert.match(data.user.id, /^[0-9a-f-]{36}$/);
  assert.match(data.token, /^[A-Za-z0-9_-]{43}$/);
  const remaining = Date.parse(data.expiresAt) - Date.now();
  assert.ok(Math.abs(remaining - 30 * 86400_000) < 60_000);
  return data;
}

function account() {
  return {
    username: '牌友_A' + randomBytes(7).toString('hex'),
    password: ' 口令🌱' + randomBytes(10).toString('hex') + ' ',
  };
}

test('reject invalid credentials before account creation', async () => {
  const input = account();
  for (const username of [null, 42, 'a', 'a-b', 'room 1', '牌'.repeat(21)]) {
    assert.deepEqual(await call('register', { ...input, username }),
      { status: 400, data: { error: 'INVALID_USERNAME' } });
  }
  for (const password of [null, 42, '        ', '🌱'.repeat(7), 'a'.repeat(129), '1234567\uD800']) {
    assert.deepEqual(await call('register', { ...input, password }),
      { status: 400, data: { error: 'INVALID_PASSWORD' } });
  }
});

test('malformed or oversize requests are client errors and never echo request bodies', async () => {
  for (const [body, status, error] of [
    ['{"password":', 400, 'BAD_REQUEST'],
    [JSON.stringify({ password: 'x'.repeat(8192) }), 413, 'BODY_TOO_LARGE'],
  ] as const) {
    const response = await fetch(`${await app.getUrl()}/v1/auth/register`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
    });
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.status, status);
    assert.deepEqual(await response.json(), { error });
  }
});

test('register, restore after restart, sign in again and revoke only the current session', async () => {
  const input = account();
  const first = issued(await call('register', { ...input, username: ' ' + input.username + ' ' }), 201);
  assert.equal(first.user.username, input.username);
  const stored = await app.get(DatabaseService).query(
    `SELECT u.password_hash, u.password_salt, s.token_hash
     FROM users u JOIN sessions s ON s.user_id = u.id WHERE u.id = $1`,
    [first.user.id],
  );
  assert.equal(stored.rows.length, 1);
  const row = stored.rows[0];
  assert.equal(row.password_hash.length, 32);
  assert.equal(row.password_salt.length, 16);
  assert.notDeepEqual(row.password_hash, Buffer.from(input.password));
  assert.deepEqual(row.token_hash, createHash('sha256').update(first.token).digest());

  await app.close();
  app = await start();
  const profile = await call('me', undefined, first.token);
  assert.deepEqual(profile, { status: 200, data: { user: first.user, expiresAt: first.expiresAt } });
  const second = issued(await call('login', { ...input, username: input.username.toLowerCase() }), 200);
  assert.deepEqual(second.user, first.user);
  assert.notEqual(second.token, first.token);
  assert.deepEqual(await call('logout', undefined, second.token), { status: 200, data: { ok: true } });
  const unauthorized = { status: 401, data: { error: 'LOGIN_REQUIRED' } };
  assert.deepEqual(await call('me'), unauthorized);
  assert.deepEqual(await call('me', undefined, second.token), unauthorized);
  assert.deepEqual(await call('me', undefined, first.token), profile);
  await app.get(DatabaseService).query('UPDATE sessions SET expires_at = now() WHERE user_id = $1', [first.user.id]);
  assert.deepEqual(await call('me', undefined, first.token), unauthorized);
});

test('concurrent case variants create a single account, failures reveal no login details', async () => {
  const input = account();
  const attempts = await Promise.all([
    call('register', input),
    call('register', { ...input, username: input.username.toLowerCase() }),
  ]);
  attempts.sort((a, b) => a.status - b.status);
  issued(attempts[0], 201);
  assert.deepEqual(attempts[1], { status: 409, data: { error: 'USERNAME_TAKEN' } });
  const rejected = { status: 401, data: { error: 'INVALID_CREDENTIALS' } };
  assert.deepEqual(await call('login', { ...input, password: input.password.trim() }), rejected);
  assert.deepEqual(await call('login', account()), rejected);
});

test('costly password operations have per-account and per-process limits', async () => {
  const limits = new AuthLimits();
  const deny = async () => { throw new Error('denied'); };
  const throttled = (error: unknown) => error instanceof HttpException && error.getStatus() === 429;
  for (let i = 0; i < 6; i++) await assert.rejects(limits.run('client', 'alice', deny), /denied/);
  await assert.rejects(limits.run('client', 'Alice', deny), throttled);
  const allowed = async () => true;
  assert.equal(await limits.run('other', 'alice', allowed), true);
  const queued = Array.from({ length: 8 }, (_, i) => limits.run('client', 'other' + i, allowed));
  await assert.rejects(limits.run('client', 'another', allowed), throttled);
  await Promise.all(queued);
  assert.equal(await limits.run('client', 'another', allowed), true);
});
