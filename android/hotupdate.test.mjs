import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import { allowedPath, digest, installHotUpdate, packHotUpdate, runtimeCompatibility, signCandidate } from '../ci/hotupdate.mjs';

const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
const config = {
  schema: 1, enabled: true, repository: 'example/game', channel: 'stable', version: 2,
  proxies: ['https://proxy.example/'], directFallback: true,
  publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('hex'),
  compat: 'a'.repeat(64), nativeCode: 12, abi: 'arm64-v8a', variant: 'release', finalized: true,
};

test('patch allowlist rejects traversal, native resources and the trusted bootstrap', () => {
  for (const path of ['../main.js', 'assets/main/../bad.js', '/chunks/a.js', 'assets/main//a',
    'assets/main/./a', 'chunks\\a.js', 'main.js', 'application.js', 'src/cocos-js/cc.js',
    'rongxia/hotupdate.json', 'assets/internal/a', 'rongxia/voice/a', 'src/effect.bin']) assert.equal(allowedPath(path), false, path);
  for (const path of ['chunks/bundle.js', 'src/settings.json', 'src/import-map.json',
    'assets/main/index.js', 'assets/main/native/ab/ab.png', 'assets/resources/index.js']) assert.equal(allowedPath(path), true, path);
});

test('real exported resources become content-addressed assets and a verifiable signed manifest', () => {
  const root = mkdtempSync(join(tmpdir(), 'rongxia-pack-'));
  const data = join(root, 'build/android/data');
  for (const path of ['rongxia', 'src', 'chunks', 'assets/main']) mkdirSync(join(data, path), { recursive: true });
  writeFileSync(join(data, 'rongxia/hotupdate.json'), JSON.stringify(config));
  writeFileSync(join(data, 'src/settings.json'), '{"launch":{}}');
  writeFileSync(join(data, 'src/import-map.json'), '{}');
  writeFileSync(join(data, 'chunks/bundle.js'), 'new script');
  writeFileSync(join(data, 'main.js'), 'trusted bootstrap');
  const nativeBefore = runtimeCompatibility(data, 'contract');
  writeFileSync(join(data, 'chunks/bundle.js'), 'changed game script');
  assert.equal(runtimeCompatibility(data, 'contract'), nativeBefore);
  writeFileSync(join(data, 'main.js'), 'changed bootstrap');
  assert.notEqual(runtimeCompatibility(data, 'contract'), nativeBefore);
  const output = packHotUpdate(root, join(root, 'candidate'));
  const privateKey = keys.privateKey.export({ format: 'pem', type: 'pkcs8' });
  const signed = signCandidate(output, privateKey);
  const envelope = JSON.parse(readFileSync(signed.output, 'utf8'));
  assert.ok(verify('RSA-SHA256', Buffer.from(envelope.payload), keys.publicKey, Buffer.from(envelope.signature, 'hex')));
  assert.equal(JSON.parse(envelope.payload).files['main.js'], undefined);
  assert.equal(signed.payload.files['chunks/bundle.js'].sha256, digest(Buffer.from('changed game script')));
  writeFileSync(join(output, 'rx-' + signed.payload.files['chunks/bundle.js'].sha256 + '.bin'), 'corrupt');
  assert.throws(() => signCandidate(output, privateKey));
});

test('bootstrap selects verified resources before business modules and confirms only after scene draw', () => {
  const calls = [], events = new Map();
  const context = {
    JavascriptJavaBridge: class {
      callStaticMethod(owner, method) { calls.push(method); return method === 'prepare' ? '{"root":"/private/patch-2/"}' : ''; }
    },
    jsb: { fileUtils: { getSearchPaths: () => ['@assets/'], setSearchPaths: paths => calls.push([...paths]) } },
    console,
  };
  vm.runInNewContext(readFileSync(new URL('../ci/hotupdate-bootstrap.js', import.meta.url), 'utf8'), context);
  assert.equal(calls[0], 'prepare');
  assert.deepEqual(calls[1], ['/private/patch-2/', '@assets/']);
  context.__rongxiaConfirmUpdate({ director: { once: (event, fn) => events.set(event, fn) },
    DirectorEvent: { AFTER_SCENE_LAUNCH: 'scene', AFTER_DRAW: 'draw' } });
  assert.equal(calls.includes('confirm'), false);
  events.get('scene')();
  assert.equal(calls.includes('confirm'), false);
  events.get('draw')();
  assert.equal(calls.at(-1), 'confirm');
});

test('a cached export needs only its data and the workflow ABI, without the temporary project config', () => {
  const root = mkdtempSync(join(tmpdir(), 'rongxia-cached-export-'));
  const data = join(root, 'build/android/data');
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, 'main.js'), "System.import('cc').then(cc => { require('jsb-adapter/engine-adapter.js'); });");
  const previous = process.env.ABI;
  try {
    process.env.ABI = 'x86_64';
    const installed = installHotUpdate(root);
    assert.equal(installed.abi, 'x86_64');
    assert.ok(readFileSync(join(data, 'main.js'), 'utf8').startsWith('// RONGXIA_HOTUPDATE_BOOTSTRAP_V1'));
  } finally {
    if (previous === undefined) delete process.env.ABI;
    else process.env.ABI = previous;
  }
});
