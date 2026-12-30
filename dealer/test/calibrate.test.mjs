import test from 'node:test';
import assert from 'node:assert/strict';
import { randomDeal } from '../dist/cards.js';
import { compilePool, scenarioScores } from '../dist/calibrate.js';

function scenarios(index = 0) {
  return ['basic', 'planner', 'net', 'holdout-cautious'].flatMap(proxy => [[], [1], [2], [1, 2]].map(opponents => ({
    proxy, opponents, opponentCount: 2, landlord: 0, initialUnused: false,
    win: index === 0 ? opponents.length === 0 : (index + opponents.length) % 5 !== 0,
  })));
}
test('finite opponent mixtures use assignment probabilities, not raw win fractions', () => {
  const scores = scenarioScores(scenarios());
  assert.equal(scores.casual, 0.5625); assert.ok(Math.abs(scores.standard - 0.16) < 1e-12); assert.equal(scores.expert, 0);
  assert.throws(() => scenarioScores(scenarios().slice(1)), /INCOMPLETE_SCENARIOS/);
  const duplicate = scenarios(); duplicate[1] = { ...duplicate[0] };
  assert.throws(() => scenarioScores(duplicate), /DUPLICATE_SCENARIO/);
});
test('holdout outcomes cannot alter calibration thresholds or difficulty assignments', () => {
  const records = Array.from({ length: 80 }, (_, i) => ({ ...randomDeal(), focusSeat: 0, scenarios: scenarios(i) }));
  const batch = { purpose: 'demo', backendRevision: 'e181581182b672c2f42cde0dfd242d496d2ce607', records, metrics: {} };
  const first = compilePool([batch]);
  const changed = structuredClone(batch);
  for (const row of changed.records) for (const scenario of row.scenarios) {
    if (scenario.proxy === 'holdout-cautious') scenario.win = !scenario.win;
  }
  const second = compilePool([changed]);
  assert.deepEqual(first.pack.header.quality.thresholds, second.pack.header.quality.thresholds);
  assert.deepEqual(first.pack.records.map(r => r.bucketByProfile), second.pack.records.map(r => r.bucketByProfile));
  assert.equal(first.pack.header.quality.status, 'experimental');
  assert.equal(second.pack.header.quality.status, 'experimental');
  assert.throws(() => compilePool([{ ...batch, records: [records[0], records[0]] }]), /DUPLICATE_RAW_LAYOUT/);
});
