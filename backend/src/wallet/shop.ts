import { requestBody, requestId, walletError } from './economy';

// Older clients lay out every entry in products as a recorder. Keep frames separate.
export const RECORDER_PRODUCTS = [
  { id: 'recorder-round', name: '记牌器 · 局', unit: 'round', price: 50 },
  { id: 'recorder-day', name: '记牌器 · 天', unit: 'day', price: 1000 },
] as const;

export const FRAME_PRODUCTS = [
  { id: 'frame-lotus', name: '荷塘月色', unit: 'frame', price: 1200 },
  { id: 'frame-neon', name: '霓虹乐章', unit: 'frame', price: 1800 },
  { id: 'frame-bunny', name: '甜心兔耳', unit: 'frame', price: 2000 },
] as const;

export function shopPurchase(body: unknown) {
  const input = requestBody(body);
  if (Object.keys(input).some(key => !['requestId','productId','quantity'].includes(key))) walletError('INVALID_SHOP_PURCHASE',400);
  requestId(body);
  const product = [...RECORDER_PRODUCTS, ...FRAME_PRODUCTS].find(item => item.id === input.productId);
  const quantity = input.quantity;
  if (!product || typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 ||
      quantity > (product.unit === 'frame' ? 1 : 999)) walletError('INVALID_SHOP_PURCHASE', 400);
  return { product, quantity, cost: product.price * quantity };
}
