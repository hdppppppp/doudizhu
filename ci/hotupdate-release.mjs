import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createPublicKey, verify } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signCandidate } from './hotupdate.mjs';

const repository = process.env.GITHUB_REPOSITORY;
const runId = process.env.RX_BUILD_RUN_ID;
assert.match(repository || '', /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/);
assert.match(runId || '', /^[0-9]+$/);
const privateKey = process.env.RONGXIA_HOTUPDATE_PRIVATE_KEY;
assert.ok(privateKey?.includes('BEGIN PRIVATE KEY'), 'Missing RONGXIA_HOTUPDATE_PRIVATE_KEY; run ci/hotupdate-key.ps1 -Upload locally');
const gh = args => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const release = tag => {
  try { return JSON.parse(gh(['api', 'repos/' + repository + '/releases/tags/' + tag])); }
  catch (error) { if (String(error.stderr).includes('404')) return null; throw error; }
};
const run = JSON.parse(gh(['api', 'repos/' + repository + '/actions/runs/' + runId]));
assert.equal(run.repository.full_name, repository);
assert.equal(run.path, '.github/workflows/android.yml');
assert.equal(run.head_branch, 'main', 'Publish only a trusted main-branch build');
assert.ok(['push', 'workflow_dispatch'].includes(run.event));
assert.equal(run.status, 'completed');
assert.equal(run.conclusion, 'success', 'The complete Android build and test workflow must pass first');
const root = resolve('out/hotupdate-publish-' + runId);
assert.ok(!existsSync(root), 'Publish workspace already exists');
mkdirSync(root, { recursive: true });
const candidates = [];
for (const abi of ['arm64-v8a', 'x86_64']) {
  const directory = join(root, abi);
  mkdirSync(directory);
  gh(['run', 'download', runId, '--repo', repository, '--name', 'rongxia-hotupdate-' + abi + '-release', '--dir', directory]);
  const candidate = JSON.parse(readFileSync(join(directory, 'candidate.json'), 'utf8'));
  assert.equal(candidate.payload.sourceSha, run.head_sha, 'Artifact source mismatch');
  assert.equal(candidate.payload.repository, repository);
  assert.equal(candidate.payload.abi, abi);
  assert.equal(candidate.payload.variant, 'release');
  assert.match(candidate.payload.channel, /^[a-z0-9-]{1,32}$/);
  const signed = signCandidate(directory, privateKey);
  candidates.push({ directory, ...signed });
}
const first = candidates[0].payload;
for (const { payload } of candidates) {
  for (const field of ['nativeCode', 'version', 'release', 'channel']) assert.equal(payload[field], first[field]);
}
assert.equal(first.release, 'hotupdate-' + first.nativeCode + '-' + first.version);
const channel = 'hotupdate-' + first.channel + '-' + first.nativeCode;
let pointer = release(channel);
assert.ok(!pointer?.immutable, 'The discovery release must remain mutable; repository immutable releases are incompatible with this channel');
if (pointer && !pointer.draft) {
  const current = join(root, 'channel-current');
  mkdirSync(current);
  for (const { output, payload } of candidates) {
    const name = output.split(/[\\/]/).at(-1);
    gh(['release', 'download', channel, '--repo', repository, '--pattern', name, '--dir', current]);
    const envelope = JSON.parse(readFileSync(join(current, name), 'utf8'));
    assert.ok(verify('RSA-SHA256', Buffer.from(envelope.payload), createPublicKey(privateKey), Buffer.from(envelope.signature, 'hex')));
    const previous = JSON.parse(envelope.payload);
    assert.equal(previous.compat, payload.compat, 'The native runtime changed. Increment the APK version and ship a new base APK first.');
    assert.ok(previous.version <= payload.version, 'Cannot move the resource channel backwards');
  }
}
const assets = join(root, 'assets');
mkdirSync(assets);
for (const { directory, output } of candidates) {
  for (const name of readdirSync(directory).filter(name => /^rx-[a-f0-9]{64}\.bin$/.test(name))) {
    const destination = join(assets, name);
    if (existsSync(destination)) assert.ok(readFileSync(destination).equals(readFileSync(join(directory, name))));
    else copyFileSync(join(directory, name), destination);
  }
  copyFileSync(output, join(assets, output.split(/[\\/]/).at(-1)));
}
assert.ok(readdirSync(assets).length <= 1000, 'GitHub Release asset count exceeded');
const notes = join(root, 'notes.md');
writeFileSync(notes, 'Cocos resource update ' + first.version + '\n\nAPK: ' + first.nativeCode + '\nSource: ' + run.head_sha + '\n\nSigned resource manifests; Android APK release selection is unchanged.\n');
let versioned = release(first.release);
if (versioned && !versioned.draft) {
  const existing = join(root, 'existing');
  mkdirSync(existing);
  for (const { output } of candidates) {
    const name = output.split(/[\\/]/).at(-1);
    gh(['release', 'download', first.release, '--repo', repository, '--pattern', name, '--dir', existing]);
    assert.ok(readFileSync(join(existing, name)).equals(readFileSync(output)), 'Resource versions are immutable; increment client/hotupdate.json version');
  }
} else {
  if (!versioned) gh(['release', 'create', first.release, '--repo', repository, '--target', run.head_sha,
    '--draft', '--prerelease', '--latest=false', '--title', 'Resources ' + first.nativeCode + '/' + first.version, '--notes-file', notes]);
  gh(['release', 'upload', first.release, '--repo', repository, '--clobber', ...readdirSync(assets).map(name => join(assets, name))]);
  gh(['release', 'edit', first.release, '--repo', repository, '--draft=false', '--prerelease', '--latest=false']);
}
// Switch discovery only after every resource has been uploaded and the versioned release is public.
if (!pointer) gh(['release', 'create', channel, '--repo', repository, '--target', run.head_sha,
  '--draft', '--prerelease', '--latest=false', '--title', 'Resource channel ' + first.channel + ' / APK ' + first.nativeCode, '--notes-file', notes]);
gh(['release', 'upload', channel, '--repo', repository, '--clobber', ...candidates.map(item => item.output)]);
if (!pointer || pointer.draft) gh(['release', 'edit', channel, '--repo', repository, '--draft=false', '--prerelease', '--latest=false']);
console.log('Published resource version ' + first.version + ' through ' + channel + '.');
