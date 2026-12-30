import { timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { createServer, type IncomingMessage } from 'node:http';
import { Dealer } from './engine.ts';
import { DealerStore } from './store.ts';
import { check, DealerError, seat } from './types.ts';

export interface ServerExtensions {
  routes?: Record<string, (body: unknown) => Promise<unknown>>;
  health?: () => Promise<Record<string, unknown>>;
}
export function createDealerServer(dealer: Dealer, token: string, extensions: ServerExtensions = {}) {
  check(token.length >= 24, 'API_KEY_TOO_SHORT');
  const expected = Buffer.from('Bearer ' + token);
  return createServer(async (request, response) => {
    const send = (status: number, value: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      response.end(JSON.stringify(value));
    };
    if (request.method === 'GET' && request.url === '/healthz') {
      try {
        const extra = await extensions.health?.() ?? {};
        send(extra.status === 'unavailable' ? 503 : 200, { status: 'ready', ...dealer.store.health(),
          automaticDifficulty: dealer.automatic, ...extra });
      } catch { send(503, { status: 'unavailable' }); }
      return;
    }
    const received = Buffer.from(request.headers.authorization ?? '');
    if (received.length !== expected.length || !timingSafeEqual(received, expected)) { send(401, { error: 'UNAUTHORIZED' }); return; }
    try {
      check(request.method === 'POST', 'METHOD_NOT_ALLOWED', 405);
      const extra = extensions.routes?.[request.url ?? ''];
      check(['/v1/deals', '/v1/policies', '/v1/results'].includes(request.url ?? '') || extra, 'NOT_FOUND', 404);
      const body = await readBody(request, extra ? 65536 : 8192);
      if (extra) { send(200, await extra(body)); return; }
      const result = request.url === '/v1/deals' ? dealer.allocate(body) : request.url === '/v1/results' ? dealer.settle(body) : (() => {
        check(!!body && typeof body === 'object', 'INVALID_OBJECT');
        const input = body as Record<string, unknown>;
        check(typeof input.gameId === 'string', 'INVALID_ID'); seat(input.landlordSeat);
        return { gameId: input.gameId, policies: dealer.policies(input.gameId, input.landlordSeat) };
      })();
      send(200, result);
    } catch (error) {
      const status = error instanceof DealerError ? error.status : 503;
      // Never log request bodies, deals, keys, SQLite values, or raw exceptions.
      send(status, { error: error instanceof DealerError ? error.code : 'DEALER_UNAVAILABLE' });
    }
  });
}
async function readBody(request: IncomingMessage, limit = 8192): Promise<unknown> {
  check(request.headers['content-type']?.split(';')[0] === 'application/json', 'JSON_REQUIRED', 415);
  if (Number(request.headers['content-length'] ?? 0) > limit) {
    request.resume();
    throw new DealerError('BODY_TOO_LARGE', 413);
  }
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    check(bytes <= limit, 'BODY_TOO_LARGE', 413);
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new DealerError('INVALID_JSON'); }
}
if (process.argv[1]?.endsWith('/server.js') || process.argv[1]?.endsWith('\\server.js')) {
  const tokenPath = process.env.DEALER_API_KEY_FILE ?? '/run/secrets/dealer_api_key';
  check(existsSync(tokenPath), 'API_KEY_FILE_REQUIRED');
  const database = process.env.DEALER_DATABASE ?? '/data/dealer.sqlite';
  mkdirSync(dirname(database), { recursive: true });
  const store = new DealerStore(database);
  const dealer = new Dealer(store, { automaticDifficulty: process.env.DEALER_AUTOMATIC_DIFFICULTY === '1',
    automaticProfileChanges: process.env.DEALER_AUTOMATIC_PROFILES === '1' });
  const server = createDealerServer(dealer, readFileSync(tokenPath, 'utf8').trim());
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.maxRequestsPerSocket = 100;
  server.listen(Number(process.env.PORT ?? 8010), '0.0.0.0');
  const stop = () => server.close(() => { store.close(); process.exit(0); });
  process.on('SIGTERM', stop); process.on('SIGINT', stop);
}
