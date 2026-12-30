import { appendFileSync, copyFileSync, cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { installAudio } from './audio.mjs';

// Only an HTTPS endpoint may override the default public API.
// Validate the original characters before URL normalization or Kotlin interpolation.
function apiBase(value) {
  if (!value) return null;
  const match = /^https:\/\/([A-Za-z0-9.-]+)(?::[1-9][0-9]{0,4})?((?:\/[A-Za-z0-9_-]+)*\/?)$/.exec(value);
  const invalid = 'RONGXIA_API_BASE must be an HTTPS origin or HTTPS URL ending in /v1/';
  assert.ok(match && match[0] === value && value.length <= 512, invalid);
  const [, host, path] = match;
  assert.ok(host.length <= 253 && host.split('.').every(label =>
    /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/.test(label)), invalid);
  assert.ok(URL.canParse(value), invalid);
  const url = new URL(value);
  assert.ok(url.hostname === host.toLowerCase(), invalid);
  if (!path || path === '/') url.pathname = '/v1/';
  else {
    assert.ok(/\/v1\/?$/.test(path), invalid);
    if (!path.endsWith('/')) url.pathname += '/';
  }
  return url.href;
}

const api = apiBase(process.env.RONGXIA_API_BASE);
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

// Android shows the project logo until the game is ready. Don't render a second
// launch screen or carry the engine's base64 splash art inside settings.json.
const settingsFile = join(output, 'data/src/settings.json');
const settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
assert.ok(settings.launch?.launchScene === 'db://assets/Table.scene');
settings.splashScreen = { totalTime: 0 };
writeFileSync(settingsFile, JSON.stringify(settings));
const application = join(output, 'data/application.js');
const script = readFileSync(application, 'utf8');
const profiler = /this\.showFPS\s*=\s*(?:true|false|![01])/;
assert.match(script, profiler);
writeFileSync(application, script.replace(profiler, 'this.showFPS = false'));
appendFileSync(join(gradle, 'cfg.cmake'), [
  '', 'set(USE_WEBVIEW OFF CACHE BOOL "Native rendering only" FORCE)',
  'set(USE_V8_DEBUGGER OFF CACHE BOOL "No remote inspector" FORCE)', '',
].join('\n'));

// Keep upstream Cocos Android sources intact and add a small Kotlin platform adapter.
replace(join(gradle, 'build.gradle'), /classpath 'com.android.tools.build:gradle:[^']+'/,
  "$&\n        classpath 'org.jetbrains.kotlin:kotlin-gradle-plugin:2.2.21'");
const build = join(app, 'build.gradle');
if (process.env.ANDROID_VARIANT === 'release') {
  const version = JSON.parse(readFileSync('client/version.json', 'utf8'));
  assert.ok(Number.isInteger(version.code) && version.code > 1 && version.code < 2100000000);
  assert.match(version.name, /^\d+\.\d+\.\d+$/);
  // Never let the exported template select a debug key or bind an empty key
  // path. CI builds an unsigned release. The signing key stays off the runner.
  const properties = join(gradle, 'gradle.properties');
  const props = readFileSync(properties, 'utf8');
  assert.match(props, /^PROP_IS_DEBUG=false\s*$/m);
  writeFileSync(properties, props.replace(/^[ \t]*#?[ \t]*RELEASE_(?:STORE_FILE|STORE_PASSWORD|KEY_ALIAS|KEY_PASSWORD)=.*$/gm, '') +
    '\nRX_VERSION_CODE=' + version.code + '\nRX_VERSION_NAME=' + version.name + '\n');
  replace(build, 'versionCode 1', 'versionCode RX_VERSION_CODE.toInteger()');
  replace(build, 'versionName "1.0"', 'versionName RX_VERSION_NAME');
  replace(build, /signingConfigs \{[\s\S]*?\n    \}\s*buildTypes \{/, 'buildTypes {');
  replace(build, /if \(project\.hasProperty\("RELEASE_STORE_FILE"\)\) \{\s*signingConfig signingConfigs.release\s*\}/, '');
  // Keep only the JNI/reflection surface; ordinary Kotlin and dependencies
  // participate in R8 optimization, renaming and resource reachability analysis.
  replace(build, "getDefaultProguardFile('proguard-android.txt')",
    "getDefaultProguardFile('proguard-android-optimize.txt')");
  copyFileSync('client/android/proguard-rules.pro', join(app, 'proguard-rules.pro'));
  assert.match(readFileSync(build, 'utf8'), /minifyEnabled true/);
  assert.match(readFileSync(build, 'utf8'), /shrinkResources true/);
  assert.doesNotMatch(readFileSync(build, 'utf8'), /signingConfig|RELEASE_STORE_FILE/);
}
replace(build, "apply plugin: 'com.android.application'", "$&\napply plugin: 'org.jetbrains.kotlin.android'");
replace(build, 'dependencies {', "dependencies {\n    implementation 'com.squareup.okhttp3:okhttp:4.12.0'");
replace(build, 'android {', `kotlin {
    compilerOptions {
        jvmTarget = org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_1_8
    }
}
android {`);
for (const file of readdirSync('client/android').filter(name => name.endsWith('.kt'))) {
  copyFileSync(join('client/android', file), join(app, 'src/com/cocos/game', file));
}
if (api) {
  const configPath = join(app, 'src/com/cocos/game/ServerConfig.kt');
  const config = readFileSync(configPath, 'utf8');
  const declaration = /^internal const val API_BASE = "[^"\r\n]*"/m;
  assert.match(config, declaration, 'Missing Android API configuration');
  writeFileSync(configPath, config.replace(declaration, 'internal const val API_BASE = ' + JSON.stringify(api)));
}
cpSync('client/android/res', join(app, 'res'), { recursive: true });
mkdirSync(join(app, 'res/xml'), { recursive: true });
copyFileSync('client/android/network_security_config.xml', join(app, 'res/xml/network_security_config.xml'));
installAudio(app);
const manifest = join(app, 'AndroidManifest.xml');
replace(manifest, 'com.cocos.game.AppActivity', 'com.cocos.game.RongxiaActivity');
replace(manifest, 'android:theme="@android:style/Theme.NoTitleBar.Fullscreen"',
  'android:theme="@style/RongxiaLaunch"');
replace(manifest, 'android:usesCleartextTraffic="true"',
  'android:usesCleartextTraffic="false" android:networkSecurityConfig="@xml/network_security_config"');
replace(manifest, '</application>', `    <activity android:name="com.cocos.game.RoomActivity"
            android:screenOrientation="sensorLandscape"
            android:theme="@android:style/Theme.Material.NoActionBar.Fullscreen"
            android:exported="false" />
    </application>`);
