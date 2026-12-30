import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Dealer, DealerStore, keyFromFile } from '../dealer/dist/index.js';
import { createDealerServer } from '../dealer/dist/server.js';
import { ModelClient } from './model.mjs';
import { createPlayHandler } from './play.mjs';

const directory = process.env.AI_DATA_DIRECTORY ?? '/data';
mkdirSync(directory, { recursive: true });
const tokenFile = process.env.AI_API_KEY_FILE ?? join(directory, 'api-key');
if (!existsSync(tokenFile) && !process.env.AI_API_KEY_FILE) {
  writeFileSync(tokenFile, randomBytes(32).toString('hex') + '\n', { mode: 0o600, flag: 'wx' });
}
const token = readFileSync(tokenFile, 'utf8').trim();
if (token.length < 24) throw new Error('API_KEY_TOO_SHORT');
const internalToken = randomBytes(32).toString('hex');
const store = new DealerStore(join(directory, 'dealer.sqlite'));
const dealer = new Dealer(store, { automaticDifficulty: process.env.AI_AUTOMATIC_DIFFICULTY !== '0',
  automaticProfileChanges: process.env.AI_AUTOMATIC_PROFILES === '1' });
const model = new ModelClient({ token: internalToken });
let child, server, stopping = false, listening = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true; model.close();
  server?.close(); server?.closeIdleConnections();
  child?.kill('SIGTERM');
  const timer = setTimeout(() => { child?.kill('SIGKILL'); process.exit(code); }, 5000);
  child?.once('exit', () => {
    clearTimeout(timer);
    try { store.close(); } catch {}
    process.exit(code);
  });
  if (!child || child.exitCode !== null) { clearTimeout(timer); store.close(); process.exit(code); }
}
process.on('SIGTERM', () => stop()); process.on('SIGINT', () => stop());
try {
  if (process.env.AI_ALLOW_DEMO_POOL === '1') {
    await store.importPack('/opt/ai-suite/demo/deal-pool.enc', keyFromFile('/opt/ai-suite/demo/DEMO_ONLY.key'), true);
  }
  child = spawn('python', ['-m', 'uvicorn', 'service.app:app', '--host', '127.0.0.1', '--port', '8001',
    '--workers', '1', '--limit-concurrency', '16', '--timeout-keep-alive', '5', '--no-access-log', '--log-level', 'warning'], {
    cwd: '/opt/hyperdou', stdio: ['ignore', 'inherit', 'inherit'],
    env: { ...process.env, AI_API_KEY: internalToken, AI_THREADS: '1', AI_DECISION_TIMEOUT_MS: '5000' },
  });
  child.once('error', () => stop(1));
  child.once('exit', () => { if (!stopping) { console.error('MODEL_PROCESS_EXITED'); stop(1); } });
  const deadline = Date.now() + 90000;
  while (true) {
    try { await model.health(); break; }
    catch { if (Date.now() >= deadline) throw new Error('MODEL_STARTUP_TIMEOUT'); await sleep(500); }
  }
  const play = createPlayHandler(dealer, model, '/opt/ai-suite/rules');
  server = createDealerServer(dealer, token, {
    routes: { '/v1/decide': body => model.decide(body), '/v1/play': play },
    health: async () => {
      const modelState = await model.health();
      return { status: 'ready', suite: 'Rongxia AI Suite', revision: process.env.SUITE_REVISION,
        model: modelState, demoPoolEnabled: process.env.AI_ALLOW_DEMO_POOL === '1' };
    },
  });
  server.requestTimeout = 10000; server.headersTimeout = 5000; server.maxRequestsPerSocket = 100;
  server.once('error', () => stop(1));
  server.listen(Number(process.env.PORT ?? 8000), '0.0.0.0', () => {
    listening = true; console.log('AI_SUITE_READY');
  });
} catch {
  console.error(listening ? 'AI_SUITE_FAILED' : 'AI_SUITE_STARTUP_FAILED');
  stop(1);
}
