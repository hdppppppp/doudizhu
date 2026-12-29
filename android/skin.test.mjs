import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { skinFrames, skinSize } from '../client/assets/TableSkin.ts';

test('reviewed table sprites stay inside their texture, never overlap, and retain source hashes', () => {
  const spec = JSON.parse(readFileSync(new URL('../ci/table-skin.json', import.meta.url), 'utf8'));
  const metadata = JSON.parse(readFileSync(new URL('../client/android/media/art.json', import.meta.url), 'utf8'));
  assert.deepEqual(Object.keys(skinFrames).sort(), Object.keys(spec).sort());
  assert.match(metadata.entries['table.rgba'], /^[a-f0-9]{64}$/);
  const frames = Object.entries(skinFrames);
  for (const [key, [x, y, w, h]] of frames) {
    assert.ok(x >= 2 && y >= 2 && x + w <= skinSize - 2 && y + h <= skinSize - 2, key);
    assert.match(metadata.sources[spec[key][0]], /^[a-f0-9]{64}$/, key);
    for (const [other, [xx, yy, ww, hh]] of frames) {
      if (key === other) continue;
      assert.ok(x + w <= xx || xx + ww <= x || y + h <= yy || yy + hh <= y, key + '/' + other);
    }
  }
});
