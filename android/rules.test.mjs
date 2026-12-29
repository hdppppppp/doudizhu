import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { identify as online } from '../backend/src/game/cards.ts';
import { identify as practice, names } from '../client/assets/Practice.ts';

test('each illustrated rules example is playable in practice and matches the server', () => {
  const source = readFileSync('client/android/RulesView.kt', 'utf8');
  const examples = source.matchAll(/\bhand\(\d+,\s*"([^"]+)",\s*"([^"]+)"/gu);
  const covered = new Set();
  for (const [, caption, ranks] of examples) {
    // Hand.onDraw alternates suits across all groups of a displayed example.
    const cards = [...ranks.replaceAll(' ', '')].map((rank, i) =>
      rank === '小' ? '小B' : rank === '大' ? '大R' : rank + 'SHCD'[i % 4]);
    const type = online(cards)?.type;
    assert.equal(names[type], caption, ranks);
    assert.equal(practice(cards), type, ranks);
    covered.add(type);
  }
  assert.deepEqual(covered, new Set(Object.keys(names)));
});
