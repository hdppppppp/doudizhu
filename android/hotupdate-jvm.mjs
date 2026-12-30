import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'rongxia-hotupdate-jvm-'));
const tools = resolve('.work/hotupdate-tools');
mkdirSync(tools, { recursive: true });
const jsonJar = join(tools, 'json.jar');
const bytes = Buffer.from(await (await fetch('https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar')).arrayBuffer());
assert.equal(createHash('sha256').update(bytes).digest('hex'), '3cf6cd6892e32e2b4c1c39e0f52f5248a2f5b37646fdfbb79a66b46b618414ed');
writeFileSync(jsonJar, bytes);
const keys = generateKeyPairSync('rsa', { modulusLength: 3072 });
const hash = value => createHash('sha256').update(value).digest('hex');
const file = content => ({ sha256: hash(content), size: Buffer.byteLength(content) });
const config = {
  publicKey: keys.publicKey.export({ format: 'der', type: 'spki' }).toString('hex'),
  compat: 'a'.repeat(64), nativeCode: 12, abi: 'arm64-v8a', variant: 'release',
  repository: 'example/game', channel: 'stable', version: 1,
  proxies: ['https://first.example/', 'https://second.example/'], directFallback: true,
};
writeFileSync(join(root, 'config.json'), JSON.stringify(config));
const baseFiles = { 'src/settings.json': file('{"launch":{}}'), 'src/import-map.json': file('{}') };
for (const [path, content] of [['src/settings.json', '{"launch":{}}'], ['src/import-map.json', '{}']]) {
  mkdirSync(join(root, 'bundled/src'), { recursive: true });
  writeFileSync(join(root, 'bundled', path), content);
}
const payload = (version, overrides = {}) => ({
  schema: 1, repository: config.repository, channel: 'stable', compat: config.compat, nativeCode: 12,
  abi: config.abi, variant: 'release', version, release: 'hotupdate-12-' + version,
  files: { ...baseFiles, ...(version === 3 ? { 'assets/main/icon.bin': file('new icon') } : {}),
    'chunks/bundle.js': file('script ' + version) }, ...overrides,
});
const envelope = payload => {
  const text = JSON.stringify(payload);
  return JSON.stringify({ payload: text, signature: sign('RSA-SHA256', Buffer.from(text), keys.privateKey).toString('hex') });
};
for (const version of [2, 3]) {
  writeFileSync(join(root, 'v' + version + '.json'), envelope(payload(version)));
  const content = 'script ' + version;
  writeFileSync(join(root, 'rx-' + hash(content) + '.bin'), content);
}
const tampered = JSON.parse(envelope(payload(2))); tampered.payload += ' ';
writeFileSync(join(root, 'rx-' + hash('new icon') + '.bin'), 'new icon');
writeFileSync(join(root, 'tampered.json'), JSON.stringify(tampered));
writeFileSync(join(root, 'wrong-compat.json'), envelope(payload(4, { compat: 'b'.repeat(64) })));
writeFileSync(join(root, 'traversal.json'), envelope(payload(4, { files: { ...baseFiles, '../main.js': file('bad') } })));
const classes = join(root, 'classes'); mkdirSync(classes);
const java = process.env.RX_TEST_JAVA || 'java';
const sources = ['client/android/HotUpdateCore.java', 'android/HotUpdateCoreTest.java'];
if (process.env.RX_TEST_ECJ) execFileSync(java, ['-jar', process.env.RX_TEST_ECJ, '-8', '-encoding', 'UTF-8', '-cp', jsonJar, '-d', classes, ...sources], { stdio: 'inherit' });
else execFileSync('javac', ['--release', '8', '-encoding', 'UTF-8', '-cp', jsonJar, '-d', classes, ...sources], { stdio: 'inherit' });
execFileSync(java, ['-cp', classes + delimiter + jsonJar, 'HotUpdateCoreTest', root], { stdio: 'inherit' });
