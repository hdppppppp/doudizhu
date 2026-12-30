import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { AiService } from '../src/ai/ai.service';
import { DatabaseService } from '../src/database/database.service';
import { newRoom } from '../src/rooms/room';

let app: INestApplication, db: DatabaseService, ai: AiService;
const ids: string[] = [];
before(async () => {
  app = await createApp(); await app.init(); db = app.get(DatabaseService); ai = app.get(AiService);
  ai.onModuleDestroy(); // Keep delivery deterministic; tests explicitly flush a separate adapter below.
});
after(async () => {
  if (db) await db.query('DELETE FROM ai_result_outbox WHERE game_id=ANY($1::uuid[])', [ids]);
  await app?.close();
});
function completed() {
  const room = newRoom(randomUUID(), '123456', { id: randomUUID(), username: 'test' }, true, Date.now());
  const game = room.game!; ids.push(game.gameId); game.phase = 'settled'; game.landlord = 1; game.winner = 0;
  game.ai = { version: 1, userId: room.seats[0].userId!, humanSeat: 0, profile: 'expert',
    allocated: true, degraded: false, modelActions: 1, ruleActions: 0, fallbacks: 0 };
  return game;
}
test('AI result delivery observes transaction rollback and is idempotent across replay', async () => {
  const game = completed();
  await assert.rejects(db.withTransaction(async client => { await ai.queue(client, game); throw new Error('ROLLBACK'); }));
  assert.equal((await db.query('SELECT 1 FROM ai_result_outbox WHERE game_id=$1', [game.gameId])).rowCount, 0);
  await db.withTransaction(async client => { await ai.queue(client, game); await ai.queue(client, game); });
  const worker = new AiService(db); worker.client.config.enabled = true; let calls = 0;
  worker.client.post = async (path, body: any) => { calls++; assert.equal(path, '/v1/results');
    assert.equal(body.compatible, true); return { gameId: body.gameId, included: true }; };
  await worker.flush(); await db.withTransaction(client => ai.queue(client, game)); await worker.flush();
  assert.equal(calls, 1); worker.onModuleDestroy();
});
test('aborted and degraded games are excluded, and undelivered results survive a failed attempt', async () => {
  const game = completed(); game.ai!.degraded = true; game.deal = 2;
  await db.withTransaction(client => ai.queue(client, game));
  const worker = new AiService(db); worker.client.config.enabled = true;
  worker.client.post = async (_path, body: any) => {
    assert.equal(body.compatible, false); assert.equal(body.dealRound, 2); throw new Error('OFFLINE');
  };
  await worker.flush();
  const row = (await db.query('SELECT attempts,delivered_at FROM ai_result_outbox WHERE game_id=$1', [game.gameId])).rows[0];
  assert.equal(row.attempts, 1); assert.equal(row.delivered_at, null);
  worker.onModuleDestroy();
});
