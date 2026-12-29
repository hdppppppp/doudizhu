import { HttpException } from '@nestjs/common';
import type { GameState } from '../game';

export const TIERS = {
  casual: { tierId: 'casual', name: '休闲场', baseCoins: 10, entryMinimum: 2000, multiplierCap: 64, reservedAmount: 1280 },
  standard: { tierId: 'standard', name: '标准场', baseCoins: 100, entryMinimum: 20000, multiplierCap: 64, reservedAmount: 12800 },
} as const;
export type TierId = keyof typeof TIERS;
export type Settlement = {
  settlementId: string; reason: 'normal' | 'forfeit' | 'void'; delta: number; balanceAfter: number;
  rawMultiplier: number; effectiveMultiplier: number; at: number;
};
export type Economy = {
  economyVersion: 1; tierId: TierId; name: string; baseCoins: number; entryMinimum: number;
  multiplierCap: number; reservedAmount: number; ownerId: string; settlement?: Settlement;
};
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
  if (input.economyVersion !== 1 || typeof input.tierId !== 'string' || !Object.hasOwn(TIERS, input.tierId)) {
    walletError('INVALID_COIN_TIER', 400);
  }
  requestId(body);
  return input.tierId as TierId;
}
export const coinDay = (now: number) => new Date(now + 8 * 3600000).toISOString().slice(0, 10);
export function forfeitLoss(game: CoinGame): number {
  const economy = game.economy!;
  return game.landlord === null || game.landlord === 0 ? economy.reservedAmount : economy.reservedAmount / 2;
}
export function coinDelta(game: CoinGame): number {
  const economy = game.economy!;
  const unit = economy.baseCoins * Math.min(game.multiplier, economy.multiplierCap);
  const landlordWon = game.winner === game.landlord;
  return game.landlord === 0 ? (landlordWon ? 2 : -2) * unit : (landlordWon ? -1 : 1) * unit;
}
export function economyView(game: CoinGame) {
  const economy = game.economy;
  if (!economy) return null;
  const { ownerId: _, ...visible } = economy;
  return { ...visible, lockedAmount: economy.settlement ? 0 : economy.reservedAmount,
    effectiveMultiplier: Math.min(game.multiplier, economy.multiplierCap),
    forfeitLoss: economy.settlement ? 0 : forfeitLoss(game) };
}
