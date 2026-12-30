import { HttpException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import type { GameState } from '../game';

export const TIERS = {
  casual: { tierId: 'casual', name: '休闲场', baseCoins: 10, entryMinimum: 2000, botMaximum: 20000 },
  standard: { tierId: 'standard', name: '标准场', baseCoins: 100, entryMinimum: 20000, botMaximum: 200000 },
} as const;
export type TierId = keyof typeof TIERS;
export type SeatAmounts = [number, number, number];
export type Settlement = {
  settlementId: string; reason: 'normal' | 'forfeit' | 'void'; delta: number; balanceAfter: number;
  rawMultiplier: number; effectiveMultiplier: number; at: number; deltas?: SeatAmounts;
};
export type Economy = {
  tierId: TierId; name: string; baseCoins: number; entryMinimum: number;
  reservedAmount: number; ownerId: string; settlement?: Settlement;
} & ({ economyVersion: 1; multiplierCap: number } | { economyVersion: 2; openingBalances: SeatAmounts });

export function openEconomy(tierId: TierId, ownerId: string, balance: number): Economy {
  const { botMaximum, ...tier } = TIERS[tierId];
  const bot = () => randomInt(tier.entryMinimum, botMaximum + 1);
  const openingBalances: SeatAmounts = [balance, bot(), bot()];
  // Seat 0 is always human. Neither role can lose more than both bots can win.
  const reservedAmount = Math.min(balance, openingBalances[1] + openingBalances[2]);
  return { ...tier, economyVersion: 2, ownerId, openingBalances, reservedAmount };
}

export type CoinGame = GameState & { economy?: Economy };
export function walletError(error: string, status = 409): never {
  throw new HttpException({ error }, status);
}
export function requestBody(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) walletError('BAD_REQUEST', 400);
  return body as Record<string, unknown>;
}
export function requestId(body: unknown): string {
  const value = requestBody(body).requestId;
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(value)) walletError('BAD_REQUEST', 400);
  return value;
}
export function chooseTier(body: unknown): TierId {
  const input = requestBody(body);
  if (input.economyVersion !== 2 || typeof input.tierId !== 'string' || !Object.hasOwn(TIERS, input.tierId)) {
    walletError('INVALID_COIN_TIER', 400);
  }
  requestId(body);
  return input.tierId as TierId;
}
export const coinDay = (now: number) => new Date(now + 8 * 3600000).toISOString().slice(0, 10);

export function coinMultiplier(economy: Economy, raw: number): number {
  return economy.economyVersion === 1 ? Math.min(raw, economy.multiplierCap) : raw;
}

// Each farmer settles separately against the landlord in both directions.
// The first seat clockwise after the landlord gets any odd bean in a split.
export function coinDeltas(economy: Economy, multiplier: number, landlord: number, winner: number): SeatAmounts {
  const unit = economy.baseCoins * coinMultiplier(economy, multiplier);
  if (!Number.isSafeInteger(unit * 2) || unit <= 0 || ![0,1,2].includes(landlord) || ![0,1,2].includes(winner)) {
    walletError('INVALID_COIN_SETTLEMENT');
  }
  const first = (landlord + 1) % 3, second = (landlord + 2) % 3;
  const sign = winner === landlord ? 1 : -1;
  let a = unit, b = unit;
  if (economy.economyVersion === 2) {
    const balances = economy.openingBalances;
    const limitA = Math.min(unit, balances[first]), limitB = Math.min(unit, balances[second]);
    const total = Math.min(balances[landlord], limitA + limitB);
    // Prefer an even split, then assign any remainder within each seat's limit.
    a = Math.max(total - limitB, Math.min(limitA, Math.ceil(total / 2)));
    b = total - a;
  }
  const deltas: SeatAmounts = [0,0,0];
  deltas[landlord] = sign * (a + b);
  deltas[first] = -sign * a;
  deltas[second] = -sign * b;
  return deltas;
}

export function economyView(game: CoinGame) {
  const economy = game.economy;
  if (!economy) return null;
  const { ownerId: _, ...visible } = economy;
  return { ...visible, lockedAmount: economy.settlement ? 0 : economy.reservedAmount,
    effectiveMultiplier: coinMultiplier(economy, game.multiplier) };
}
