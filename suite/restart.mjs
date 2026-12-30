import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const container = process.env.AI_SUITE_CONTAINER ?? 'ai-suite-test';
const base = process.env.AI_SUITE_URL ?? 'http://127.0.0.1:8000';
const reportFile = process.argv[2];
const token = execFileSync('docker', ['exec', container, 'cat', '/data/api-key'], { encoding: 'utf8' }).trim();
const records = JSON.parse(readFileSync(reportFile + '.private', 'utf8'));
assert.equal(createHash('sha256').update(token).digest('hex'), records.tokenSha256);
async function post(route, body) {
  const response = await fetch(base + route, { method: 'POST', headers: { Authorization: 'Bearer ' + token,
    'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal(response.status, 200); return response.json();
}
for (const row of records.allocations) assert.deepEqual(await post('/v1/deals', row.request), row.expected);
for (const row of records.decisions) {
  const value = await post(row.route, row.request);
  assert.deepEqual(value.action, row.expected.action);
}
const report = JSON.parse(readFileSync(reportFile, 'utf8'));
report.restart = { persistentKey: true, allocationParityChecks: records.allocations.length,
  decisionParityChecks: records.decisions.length, pass: true };
writeFileSync(reportFile, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ restart: report.restart }));
