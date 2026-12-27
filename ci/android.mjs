import { copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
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
copyFileSync('client/android/RongxiaActivity.kt', join(app, 'src/com/cocos/game/RongxiaActivity.kt'));
const manifest = join(app, 'AndroidManifest.xml');
replace(manifest, 'com.cocos.game.AppActivity', 'com.cocos.game.RongxiaActivity');
replace(manifest, 'android:usesCleartextTraffic="true"', 'android:usesCleartextTraffic="false"');
