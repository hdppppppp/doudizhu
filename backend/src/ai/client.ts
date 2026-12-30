import { readFileSync } from 'node:fs';
import type { AiConfig, AiProfile } from './contracts';

export function aiConfig(env: NodeJS.ProcessEnv = process.env): AiConfig {
  const base = new URL(env.AI_BASE_URL ?? 'http://127.0.0.1:8000');
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('INVALID_AI_BASE_URL');
  }
  const token = (env.AI_API_KEY?.trim() || (env.AI_API_KEY_FILE ? readFileSync(env.AI_API_KEY_FILE, 'utf8') : '')).trim();
  if (token && token.length < 24) throw new Error('AI_API_KEY_TOO_SHORT');
  const timeoutMs = Number(env.AI_TIMEOUT_MS ?? 1500);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 5000) throw new Error('INVALID_AI_TIMEOUT');
  const profile = env.AI_PROFILE ?? 'standard';
  if (!['casual', 'standard', 'expert'].includes(profile)) throw new Error('INVALID_AI_PROFILE');
  return { enabled: env.AI_ENABLED !== '0' && token.length >= 24, baseUrl: base.href.endsWith('/') ? base.href.slice(0, -1) : base.href,
    token, timeoutMs, profile: profile as AiProfile };
}

export class AiClient {
  private failures = 0;
  private retryAt = 0;
  constructor(readonly config: AiConfig = aiConfig()) {}
  get enabled() { return this.config.enabled; }
  async post(path: string, body: unknown): Promise<Record<string, any>> {
    if (!this.enabled || Date.now() < this.retryAt) throw new Error('AI_UNAVAILABLE');
    try {
      const response = await fetch(this.config.baseUrl + path, { method: 'POST', headers: {
        Authorization: 'Bearer ' + this.config.token, 'Content-Type': 'application/json',
      }, body: JSON.stringify(body), signal: AbortSignal.timeout(this.config.timeoutMs) });
      if (!response.ok) { await response.body?.cancel(); throw new Error('AI_HTTP_' + response.status); }
      const reader = response.body?.getReader();
      if (!reader) throw new Error('AI_EMPTY_RESPONSE');
      const chunks: Uint8Array[] = []; let bytes = 0;
      try {
        while (true) {
          const chunk = await reader.read(); if (chunk.done) break;
          bytes += chunk.value.byteLength;
          if (bytes > 131072) throw new Error('AI_RESPONSE_TOO_LARGE');
          chunks.push(chunk.value);
        }
      } finally { await reader.cancel().catch(() => {}); }
      const value: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('AI_INVALID_RESPONSE');
      this.failures = 0;
      return value as Record<string, any>;
    } catch {
      if (++this.failures >= 3) this.retryAt = Date.now() + 5000;
      // No hands, credentials, upstream response bodies or transport errors in logs.
      throw new Error('AI_UNAVAILABLE');
    }
  }
}
