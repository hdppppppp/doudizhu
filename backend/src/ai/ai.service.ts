import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DatabaseService } from '../database/database.service';
import type { Room } from '../rooms/room';
import { GameAi } from './game-ai';

@Injectable()
export class AiService extends GameAi implements OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private flushing = false;
  private stopped = false;
  constructor(private readonly db: DatabaseService) { super(); }
  start() {
    Logger.log(this.client.enabled ? 'AI adapter enabled' : 'AI adapter inactive; configure AI_API_KEY or AI_API_KEY_FILE', 'AI');
    this.timer = setInterval(() => { void this.flush().catch(() => {}); }, 1000);
    this.timer.unref();
  }
  onModuleDestroy() { this.stopped = true; clearInterval(this.timer); }
  async queue(client: PoolClient, game: Room['game'], removed = false) {
    if (!game?.ai?.allocated || (game.phase !== 'settled' && !removed)) return;
    const completed = game.phase === 'settled' && !['forfeit', 'void'].includes(game.economy?.settlement?.reason ?? '');
    const body = { gameId: game.gameId, userId: game.ai.userId, landlordSeat: game.landlord ?? 0,
      winnerSeat: game.winner ?? game.ai.humanSeat, status: completed ? 'completed' : 'aborted',
      compatible: completed && !game.ai.degraded && game.rulesVersion === 3, dealRound: game.deal };
    // The outbox commits together with the business result. A rollback never trains the difficulty controller.
    await client.query(`INSERT INTO ai_result_outbox(game_id,body) VALUES($1,$2)
      ON CONFLICT(game_id) DO NOTHING`, [game.gameId, body]);
  }
  async flush() {
    if (this.flushing || this.stopped || !this.client.enabled) return;
    this.flushing = true;
    try {
      for (let i = 0; i < 8 && !this.stopped; i++) {
        const keepGoing = await this.db.withTransaction(async client => {
          const { rows } = await client.query<{ game_id: string; body: Record<string, unknown>; attempts: number }>(`
            SELECT game_id,body,attempts FROM ai_result_outbox WHERE delivered_at IS NULL AND next_attempt_at<=now()
            ORDER BY next_attempt_at LIMIT 1 FOR UPDATE SKIP LOCKED`);
          const row = rows[0]; if (!row) return false;
          try {
            const answer = await this.client.post('/v1/results', row.body);
            if (answer.gameId !== row.game_id || typeof answer.included !== 'boolean') throw new Error('INVALID_AI_RESULT');
            await client.query('UPDATE ai_result_outbox SET delivered_at=now() WHERE game_id=$1', [row.game_id]);
            return true;
          } catch {
            await client.query(`UPDATE ai_result_outbox SET attempts=least(attempts+1,1000),
              next_attempt_at=now()+($2 * interval '1 second') WHERE game_id=$1`,
            [row.game_id, Math.min(60, 5 * 2 ** Math.min(row.attempts, 4))]);
            return false;
          }
        });
        if (!keepGoing) break;
      }
    } finally { this.flushing = false; }
  }
}
