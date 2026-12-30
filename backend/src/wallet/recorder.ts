import { requestBody, requestId, walletError } from './economy';

// One unit is one game or 24 hours. Bulk purchases use the same unit price.
export const RECORDER_PRODUCTS = [
  { id: 'recorder-round', name: '记牌器 · 局', unit: 'round', price: 50 },
  { id: 'recorder-day', name: '记牌器 · 天', unit: 'day', price: 1000 },
] as const;
export const RECORDER_DAY = 86_400_000;
export type RecorderSource = 'day' | 'round' | 'none';

export function recorderPurchase(body: unknown) {
  const input = requestBody(body);
  if (Object.keys(input).some(key => !['requestId','productId','quantity'].includes(key))) walletError('INVALID_SHOP_PURCHASE',400);
  requestId(body);
  const product = RECORDER_PRODUCTS.find(item => item.id === input.productId);
  const quantity = input.quantity;
  if (!product || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
    walletError('INVALID_SHOP_PURCHASE', 400);
  }
  return { product, quantity, cost: product.price * quantity };
}

export function recorderSource(rounds: number, expiresAt: number, now: number): RecorderSource {
  return expiresAt > now ? 'day' : rounds > 0 ? 'round' : 'none';
}
