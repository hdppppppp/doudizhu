import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const [root, abi] = process.argv.slice(2);
assert.ok(['arm64-v8a', 'x86_64'].includes(abi));
const read = file => JSON.parse(readFileSync(file, 'utf8'));
const write = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const settings = join(root, 'settings', 'v2', 'packages');
const enginePath = join(settings, 'engine.json');
const engine = read(enginePath);
const profile = engine.modules.configs[engine.modules.globalConfigKey];
const disabled = new Set(['webview', 'spine', 'video', 'terrain', 'dragon-bones', 'tiled-map',
  'physics-ammo', 'physics-2d-box2d', 'light-probe', 'particle', 'marionette']);
profile.includeModules = profile.includeModules.filter(name => !disabled.has(name));
console.log('Cocos modules', profile.includeModules.join(', '));
for (const feature of ['graphics', '2d', 'ui', 'tween']) assert.ok(profile.includeModules.includes(feature));
write(enginePath, engine);
const projectPath = join(settings, 'project.json');
const project = read(projectPath);
project.general.designResolution = { width: 1280, height: 720, fitWidth: false, fitHeight: true };
write(projectPath, project);
cpSync('client/assets', join(root, 'assets'), { recursive: true });
const build = read('client/android.json');
assert.equal(build.startScene, read('client/assets/Table.scene.meta').uuid);
build.packages.android.appABIs = [abi];
write(join(root, 'android.json'), build);
