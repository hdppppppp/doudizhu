import assert from 'node:assert/strict';
import { createHash, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const allowedPath = path => {
  if (!/^[A-Za-z0-9_./@-]{1,240}$/.test(path) || path.split('/').some(part => !part || part === '.' || part === '..')) return false;
  return ['src/settings.json', 'src/import-map.json'].includes(path) ||
    ['assets/main/', 'assets/resources/', 'chunks/'].some(prefix => path.startsWith(prefix));
};
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const write = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
const filesIn = directory => readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  assert.ok(!entry.isSymbolicLink(), 'Symlinks are not allowed in update inputs');
  const path = join(directory, entry.name);
  return entry.isDirectory() ? filesIn(path) : [path];
});

export function validateConfig(config) {
  assert.equal(config.schema, 1);
  assert.match(config.repository, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
  assert.match(config.channel, /^[a-z0-9-]{1,32}$/);
  assert.ok(Number.isSafeInteger(config.version) && config.version > 0);
  assert.ok(Array.isArray(config.proxies) && config.proxies.length >= 1 && config.proxies.length <= 8);
  for (const proxy of config.proxies) assert.match(proxy, /^https:\/\/[A-Za-z0-9.-]+\/$/);
  assert.equal(typeof config.directFallback, 'boolean');
  assert.equal(config.enabled, true, 'Initialize the update signing key with ci/hotupdate-key.ps1 first');
  assert.match(config.publicKey, /^[a-f0-9]{500,1600}$/);
  const key = createPublicKey({ key: Buffer.from(config.publicKey, 'hex'), format: 'der', type: 'spki' });
  assert.equal(key.asymmetricKeyType, 'rsa');
  assert.ok(key.asymmetricKeyDetails.modulusLength >= 3072);
}

/** Changes to Android code, the engine contract, or the trusted key require a new APK. */
export function nativeCompatibility(repo = '.') {
  const config = read(join(repo, 'client/hotupdate.json'));
  const { version: ignored, ...nativeConfig } = config;
  const hash = createHash('sha256').update(JSON.stringify(nativeConfig)).update(process.env.RONGXIA_API_BASE || '');
  const paths = [
    'client/version.json', 'client/android.json', 'ci/android.mjs', 'ci/audio.mjs',
    'ci/project.mjs', 'ci/hotupdate.mjs', 'ci/hotupdate-bootstrap.js', 'ci/game-media.py',
    ...filesIn(join(repo, 'client/android')).map(file => relative(repo, file).replaceAll('\\', '/')),
  ].sort();
  for (const path of paths) hash.update(path + '\0').update(readFileSync(join(repo, path))).update('\0');
  return hash.digest('hex');
}

// Everything outside the patch allowlist is part of the APK runtime contract.
// This also catches engine module stripping, shader changes and native-only art/audio.
export function runtimeCompatibility(data, sourceCompatibility) {
  const hash = createHash('sha256').update(sourceCompatibility);
  for (const path of filesIn(data).sort()) {
    const name = relative(data, path).replaceAll('\\', '/');
    if (allowedPath(name) || name === 'rongxia/hotupdate.json') continue;
    hash.update(name + '\0').update(readFileSync(path)).update('\0');
  }
  return hash.digest('hex');
}

export function installHotUpdate(project, repo = '.') {
  const config = read(join(repo, 'client/hotupdate.json'));
  validateConfig(config);
  const variant = process.env.ANDROID_VARIANT || 'debug';
  assert.match(variant, /^(debug|release)$/);
  // The pristine export cache intentionally excludes the temporary project config.
  const abi = process.env.ABI || read(join(project, 'android.json')).packages.android.appABIs[0];
  assert.ok(['arm64-v8a', 'x86_64'].includes(abi));
  const data = join(project, 'build/android/data');
  const generated = {
    ...config, abi, variant, compat: nativeCompatibility(repo),
    nativeCode: variant === 'release' ? read(join(repo, 'client/version.json')).code : 1,
  };
  mkdirSync(join(data, 'rongxia'), { recursive: true });
  const entry = join(data, 'main.js');
  const initial = readFileSync(entry, 'utf8');
  assert.ok(!initial.includes('RONGXIA_HOTUPDATE_BOOTSTRAP_V1'), 'The pristine export must be used');
  const marker = "require('jsb-adapter/engine-adapter.js');";
  assert.equal(initial.split(marker).length, 2, 'Unexpected Cocos main.js template');
  const hook = marker + '\n        if (globalThis.__rongxiaConfirmUpdate) globalThis.__rongxiaConfirmUpdate(cc);';
  writeFileSync(entry, '// RONGXIA_HOTUPDATE_BOOTSTRAP_V1\n' + readFileSync(join(repo, 'ci/hotupdate-bootstrap.js'), 'utf8') + '\n' + initial.replace(marker, hook));
  write(join(data, 'rongxia/hotupdate.json'), generated);
  return generated;
}

export function finalizeHotUpdate(project) {
  const data = join(project, 'build/android/data');
  const path = join(data, 'rongxia/hotupdate.json');
  const config = read(path);
  assert.ok(!config.finalized, 'Runtime compatibility already finalized');
  config.compat = runtimeCompatibility(data, config.compat);
  config.finalized = true;
  write(path, config);
}

export function packHotUpdate(project, destination) {
  const data = join(project, 'build/android/data');
  const config = read(join(data, 'rongxia/hotupdate.json'));
  validateConfig(config);
  assert.equal(config.finalized, true, 'Finalize the APK runtime contract after media installation');
  destination ||= join('out', 'rongxia-hotupdate-' + config.abi + '-' + config.variant);
  assert.ok(!existsSync(destination), 'Candidate directory already exists: ' + destination);
  mkdirSync(destination, { recursive: true });
  const files = {};
  let total = 0;
  for (const source of filesIn(data).sort()) {
    const path = relative(data, source).replaceAll('\\', '/');
    if (!allowedPath(path)) continue;
    const bytes = readFileSync(source);
    assert.ok(bytes.length <= 32 * 1024 * 1024, 'Resource exceeds 32 MiB: ' + path);
    const sha256 = digest(bytes);
    files[path] = { size: bytes.length, sha256 };
    total += bytes.length;
    const asset = join(destination, 'rx-' + sha256 + '.bin');
    if (!existsSync(asset)) copyFileSync(source, asset);
  }
  assert.ok(files['src/settings.json'] && files['src/import-map.json'], 'Missing startup metadata');
  assert.ok(Object.keys(files).length <= 900 && total <= 160 * 1024 * 1024, 'Resource set exceeds update limits');
  const payload = {
    schema: 1, repository: config.repository, channel: config.channel, nativeCode: config.nativeCode,
    compat: config.compat, abi: config.abi, variant: config.variant, version: config.version,
    release: 'hotupdate-' + config.nativeCode + '-' + config.version,
    sourceSha: process.env.GITHUB_SHA || 'local', files,
  };
  write(join(destination, 'candidate.json'), { payload, publicKey: config.publicKey });
  console.log('Prepared ' + Object.keys(files).length + ' resources (' + total + ' bytes) in ' + destination);
  return destination;
}

export function signCandidate(directory, privateKey) {
  const candidate = read(join(directory, 'candidate.json'));
  const publicKey = createPublicKey(privateKey).export({ format: 'der', type: 'spki' }).toString('hex');
  assert.equal(publicKey, candidate.publicKey, 'The signing key does not match the APK trust key');
  const { payload } = candidate;
  assert.ok(['arm64-v8a', 'x86_64'].includes(payload.abi));
  assert.ok(['debug', 'release'].includes(payload.variant));
  assert.ok(Number.isSafeInteger(payload.version) && payload.version > 0);
  assert.match(payload.compat, /^[a-f0-9]{64}$/);
  for (const [path, item] of Object.entries(payload.files)) {
    assert.ok(allowedPath(path), 'Unsafe resource path');
    assert.match(item.sha256, /^[a-f0-9]{64}$/);
    const bytes = readFileSync(join(directory, 'rx-' + item.sha256 + '.bin'));
    assert.equal(bytes.length, item.size);
    assert.equal(digest(bytes), item.sha256, 'Resource differs from manifest');
  }
  const text = JSON.stringify(payload);
  const envelope = { payload: text, signature: sign('RSA-SHA256', Buffer.from(text), privateKey).toString('hex') };
  assert.ok(verify('RSA-SHA256', Buffer.from(text), createPublicKey(privateKey), Buffer.from(envelope.signature, 'hex')));
  const output = join(directory, 'update-' + payload.abi + '-' + payload.variant + '.json');
  write(output, envelope);
  return { output, payload };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, project, destination] = process.argv.slice(2);
  if (command === 'pack') packHotUpdate(project, destination);
  else if (command === 'finalize') finalizeHotUpdate(project);
  else if (command === 'keygen') {
    // Consumed only by the local DPAPI provisioning script; never log this JSON in CI.
    const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
    process.stdout.write(JSON.stringify({
      publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('hex'),
      privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }),
    }));
  } else throw new Error('Usage: node ci/hotupdate.mjs pack <project> [output]');
}
