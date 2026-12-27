import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Bind the checked-in PCM files to Android resources at export time. Rendering
// the voice library is an optional asset-editing step, never part of the build.
export function installAudio(app) {
  const raw = join(app, 'res/raw');
  const src = join(app, 'src/com/cocos/game');
  mkdirSync(raw, { recursive: true });
  mkdirSync(src, { recursive: true });
  const entries = [];
  for (const [folder, prefix, rate] of [['sfx', 'rx_', 32000], ['voice', 'vo_', 24000]]) {
    const dir = join('client/android', folder);
    const files = readdirSync(dir).filter(file => file.endsWith('.wav')).sort();
    if (folder === 'voice') {
      const text = JSON.parse(readFileSync(join(dir, 'lines.json'), 'utf8'));
      assert.deepEqual(files, Object.keys(text).sort().map(key => key + '.wav'));
    }
    for (const file of files) {
      assert.ok(file.startsWith(prefix) && /^[a-z0-9_]+\.wav$/.test(file), file);
      const sample = readFileSync(join(dir, file));
      assert.equal(sample.toString('ascii', 0, 4), 'RIFF', file);
      assert.equal(sample.toString('ascii', 36, 40), 'data', file);
      assert.equal(sample.readUInt16LE(20), 1, file); // PCM
      assert.equal(sample.readUInt16LE(22), 1, file);
      assert.equal(sample.readUInt32LE(24), rate, file);
      assert.equal(sample.readUInt16LE(34), 16, file);
      const size = sample.readUInt32LE(40);
      assert.ok(size > 0 && size + 44 === sample.length && size < 1024 * 1024, file);
      const id = file.slice(0, -4);
      const voice = folder === 'voice';
      const key = voice ? id : id.slice(prefix.length);
      const ms = voice ? Math.ceil(size * 1000 / (rate * 2)) : 0;
      entries.push('    "' + key + '" to AudioClip(R.raw.' + id + ', ' + ms + '),');
      copyFileSync(join(dir, file), join(raw, file));
    }
  }
  writeFileSync(join(src, 'AudioBank.kt'), [
    'package com.cocos.game', '', 'import io.github.hdppppppp.doudizhu.R', '',
    'internal class AudioClip(val resource: Int, val speechMs: Int)',
    'internal val audioBank = mapOf(', ...entries, ')', '',
  ].join('\n'));
}
