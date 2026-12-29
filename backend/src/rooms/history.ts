import type { PoolClient } from 'pg';
import type { Room } from './room';

// Only final results and public player names are archived. Room deletion and
// confirmation of a settlement never remove a player's account history.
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
      economy: coins && game.economy ? {
        tierId: game.economy.tierId, name: game.economy.name, baseCoins: game.economy.baseCoins,
        multiplier: coins.effectiveMultiplier, reason: coins.reason, delta: coins.delta,
        balanceAfter: coins.balanceAfter,
      } : undefined,
    };
    await client.query(`
      INSERT INTO match_history (user_id, game_id, mode, score, record)
      VALUES ($1, $2, $3, $4, $5) ON CONFLICT (user_id, game_id) DO NOTHING`,
    [seat.userId, game.gameId, mode, game.scores[mySeat], record]);
  }
}
