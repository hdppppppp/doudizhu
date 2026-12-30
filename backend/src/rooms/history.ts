import type { PoolClient } from 'pg';
import type { Room } from './room';

// Summaries stay small; private replay data lives in a separate column and is
// readable only through the participant's completed history. Both are committed
// with settlement, so room deletion and rematches cannot discard the archive.
export async function saveHistory(client: PoolClient, room: Pick<Room, 'code' | 'seats'>, game: Room['game']) {
  if (!game) return;
  const coins = game.economy?.settlement;
  if (coins?.reason === 'void' || (game.phase !== 'settled' && coins?.reason !== 'forfeit')) return;
  const participants = game.participants ?? room.seats;
  const completedAt = coins?.at ?? game.events.at(-1)?.at ?? Date.now();
  const mode = game.quick ? 'quick' : 'friends';
  const players = participants.map(seat => ({ username: seat.username, computer: seat.userId === null }));
  for (const [mySeat, seat] of participants.entries()) {
    if (!seat.userId) continue;
    const record = {
      gameId: game.gameId, mode, completedAt, mySeat, players,
      roomCode: game.quick ? null : room.code,
      landlord: game.landlord, winner: game.winner, scores: game.scores,
      multiplier: game.multiplier, baseScore: game.highBid, bombs: game.bombs, spring: game.spring,
      replayAvailable: !!game.replay,
      economy: coins && game.economy ? {
        tierId: game.economy.tierId, name: game.economy.name, baseCoins: game.economy.baseCoins,
        multiplier: coins.effectiveMultiplier, reason: coins.reason, delta: coins.delta,
        balanceAfter: coins.balanceAfter, economyVersion: game.economy.economyVersion,
        ...(game.economy.economyVersion === 2 ? { openingBalances: game.economy.openingBalances, deltas: coins.deltas } : {}),
      } : undefined,
    };
    await client.query(`
      INSERT INTO match_history (user_id, game_id, mode, score, record, replay)
      VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (user_id, game_id) DO NOTHING`,
    [seat.userId, game.gameId, mode, game.scores[mySeat], record, game.replay ?? null]);
  }
}
