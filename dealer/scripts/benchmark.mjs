import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { execFileSync } from 'node:child_process';
const base = process.env.DEALER_URL ?? 'http://127.0.0.1:8010';
const token = readFileSync(process.env.DEALER_API_KEY_FILE, 'utf8').trim();
const headers = { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
const levels = [];
for (const clients of [1, 4, 16]) {
  let next = 0, successes = 0, pool = 0, failed = 0;
  const times = [], begun = performance.now();
  await Promise.all(Array.from({ length: clients }, async () => {
    while (next < 600) {
      const index = next++, start = performance.now();
      const response = await fetch(base + '/v1/deals', { method: 'POST', headers,
        body: JSON.stringify({ gameId: randomUUID(), userId: 'bench-' + index % 64, humanSeat: 0,
          mode: 'quick', rulesVersion: 3, computers: [false, true, true] }) });
      const body = await response.json();
      if (!response.ok || new Set([...(body.cards?.hands.flat() ?? []), ...(body.cards?.kitty ?? [])]).size !== 54) failed++;
      else { successes++; pool += Number(body.meta.source === 'pool'); }
      times.push(performance.now() - start);
    }
  }));
  times.sort((a, b) => a - b);
  const duration = (performance.now() - begun) / 1000;
  levels.push({ clients, requests: times.length, successes, failed, poolAllocations: pool,
    elapsedSeconds: duration, requestsPerSecond: successes / duration,
    meanMs: times.reduce((s, n) => s + n, 0) / times.length,
    p95Ms: times[Math.ceil(times.length * 0.95) - 1], p99Ms: times[Math.ceil(times.length * 0.99) - 1] });
}
const peak = Number(execFileSync('docker', ['exec', 'dealer-test', 'cat', '/sys/fs/cgroup/memory.peak'], { encoding: 'utf8' }).trim());
const result = { scope: 'Standalone dealer only; synthetic structural fixture; not game-table or model capacity',
  limits: { cpus: 2, memoryMiB: 192 }, levels, containerPeakMiB: peak / 1048576,
  pass: levels.every(l => l.failed === 0 && l.poolAllocations >= 400 && l.p95Ms <= 50) };
writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify(result));
if (!result.pass) process.exitCode = 1;
