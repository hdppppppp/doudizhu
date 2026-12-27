import { appendFileSync, copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const root = process.argv[2];
const android = join(root, 'native/engine/android');
const output = join(root, 'build/android');
const gradle = join(output, 'proj');
const app = join(android, 'app');

function replace(path, before, after) {
  const initial = readFileSync(path, 'utf8');
  const changed = initial.replace(before, after);
  assert.notEqual(changed, initial, 'Unexpected Cocos Android template in ' + path);
  writeFileSync(path, changed);
}

// Override the single generated app_name. The native template is a separate res root.
replace(join(gradle, 'res/values/strings.xml'), /(<string name="app_name"[^>]*>)[^<]*/, '$1榕下牌局');
for (const dir of readdirSync(join(android, 'res')).filter(name => name.startsWith('mipmap-'))) {
  copyFileSync('client/icon.png', join(android, 'res', dir, 'ic_launcher.png'));
}
copyFileSync('cli/packages/engine/LICENSE', join(output, 'data/LICENSE-Cocos.txt'));
const licenses = join(output, 'data/licenses');
mkdirSync(licenses, { recursive: true });
const upstream = 'cli/packages/engine/licenses';
for (const file of readdirSync(upstream).filter(name => /^(LICENSE_|zlib\.js_license)/.test(name))) {
  copyFileSync(join(upstream, file), join(licenses, file));
}
const template = readFileSync(join(app, 'src/com/cocos/game/AppActivity.java'), 'utf8');
const notice = template.match(/\/\*[\s\S]*?\*\//)?.[0];
assert.ok(notice?.includes('Copyright'));
writeFileSync(join(licenses, 'Cocos-Android-template.txt'), notice);

// The debug export otherwise draws counters on top of the player's leftmost cards.
replace(join(output, 'data/application.js'), 'this.showFPS = true', 'this.showFPS = false');
appendFileSync(join(gradle, 'cfg.cmake'), [
  '', 'set(USE_WEBVIEW OFF CACHE BOOL "Native rendering only" FORCE)',
  'set(USE_V8_DEBUGGER OFF CACHE BOOL "No remote inspector" FORCE)', '',
].join('\n'));

// Keep upstream Cocos Android sources intact and add a small Kotlin platform adapter.
replace(join(gradle, 'build.gradle'), /classpath 'com.android.tools.build:gradle:[^']+'/,
  "$&\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.2.21'");
const build = join(app, 'build.gradle');
replace(build, "apply plugin: 'com.android.application'", "$&\napply plugin: 'org.jetbrains.kotlin.android'");
replace(build, 'android {', `kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8
    }
}
android {`);
for (const file of readdirSync('client/android').filter(name => name.endsWith('.kt'))) {
  copyFileSync(join('client/android', file), join(app, 'src/com/cocos/game', file));
}
mkdirSync(join(app, 'res/xml'), { recursive: true });
copyFileSync('client/android/network_security_config.xml', join(app, 'res/xml/network_security_config.xml'));
const raw = join(app, 'res/raw');
mkdirSync(raw, { recursive: true });
for (const file of readdirSync('client/android/sfx').filter(name => /^rx_[a-z]+\.wav$/.test(name))) {
  copyFileSync(join('client/android/sfx', file), join(raw, file));
}
const manifest = join(app, 'AndroidManifest.xml');
replace(manifest, 'com.cocos.game.AppActivity', 'com.cocos.game.RongxiaActivity');
replace(manifest, 'android:usesCleartextTraffic="true"',
  'android:usesCleartextTraffic="false" android:networkSecurityConfig="@xml/network_security_config"');
replace(manifest, '</application>', `    <activity android:name="com.cocos.game.RoomActivity"
            android:screenOrientation="sensorLandscape"
            android:theme="@android:style/Theme.Material.NoActionBar.Fullscreen"
            android:exported="false" />
    </application>`);
