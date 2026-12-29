import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installAudio } from '../ci/audio.mjs';
import { alertTime, animation, callout, CountAlert, CuePlayer, dealSounds, playSounds } from '../client/assets/Effects.ts';
import { cards, check, exercises } from '../client/assets/Hand.ts';
import { impact } from '../client/assets/Motion.ts';
import { names } from '../client/assets/Practice.ts';

const dir = 'client/android/voice';
const lines = JSON.parse(readFileSync(join(dir, 'lines.json'), 'utf8'));
const clip = key => readFileSync(join(dir, key + '.wav'));
const seconds = key => (clip(key).length - 44) / 48000;
const ranks = ['3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A', '2'];
const spoken = [...'三四五六七八九十勾圈K尖二'];

test('each selectable voice covers the same calls and finishes before its one- or two-card warning', () => {
  const { packs, effects } = JSON.parse(readFileSync('client/android/media/index.json', 'utf8'));
  assert.equal(packs[0].id, 'mandarin');
  assert.equal(new Set(packs.map(pack => pack.id)).size, packs.length);
  const languages = [...new Set(packs.map(pack => pack.language))];
  assert.equal(languages.length, 17);
  assert.equal(packs.length, 33);
  for (const lang of languages) {
    const variants = packs.filter(pack => pack.language === lang);
    if (lang === 'guangxi') {
      assert.deepEqual(variants.map(pack => pack.gender), ['original']);
      continue;
    }
    assert.deepEqual(variants.map(pack => pack.gender), ['female', 'male']);
    const [female, male] = variants;
    assert.equal(female.id, lang);
    assert.equal(male.id, lang + '_male');
    assert.equal(female.label, male.label);
    for (const cue of Object.keys(female.clips)) {
      assert.notEqual(female.clips[cue][2], male.clips[cue][2], lang + '/' + cue);
    }
    for (const cue of ['pair_2', 'pair_a', 'straight']) {
      assert.equal(female.clips['vo_cpu_' + cue][2], male.clips['vo_' + cue][2]);
      assert.equal(male.clips['vo_cpu_' + cue][2], female.clips['vo_' + cue][2]);
    }
  }
  assert.deepEqual(packs.slice(0, 2).map(pack => pack.clips.vo_double_4[3]), ['V018', 'V017']);
  const expected = [...Object.keys(lines), 'vo_bid0', 'vo_bid1', 'vo_bid2', 'vo_bid3', 'vo_pass',
    'vo_call', 'vo_no_call', 'vo_rob', 'vo_no_rob', 'vo_double_1', 'vo_double_2', 'vo_double_4'].sort();
  for (const { id, clips } of packs) {
    assert.deepEqual(Object.keys(clips).sort(), expected, id);
    assert.notEqual(clips.vo_left_1[2], clips.vo_left_2[2], id);
    for (const type of Object.keys(names)) {
      const hand = ['single', 'pair', 'triple'].includes(type) ? ranks.map(rank => rank + 'S') : ['KS'];
      if (type === 'single') hand.push('大R', '小B');
      for (const card of hand) {
        const key = callout(type, card);
        const seconds = clips[key][1] / 1000;
        assert.ok(seconds > 0 && seconds <= 5.3, id + '/' + key);
        for (const reduced of [false, true]) for (const count of ['one', 'two']) {
          const cues = playSounds(type, card, impact(animation(type), 8), count, reduced, true, seconds);
          assert.equal(cues[0].name, key);
          assert.equal(cues.at(-1).name, count === 'one' ? 'vo_left_1' : 'vo_left_2');
          assert.ok(cues.at(-1).at >= seconds + .07, id + '/' + key);
          assert.ok(cues.every((cue, i) => !i || cue.at >= cues[i - 1].at), id + '/' + key);
        }
      }
    }
  }
  for (const [a, b] of [['uiClick', 'uiBack'], ['pick', 'drop'], ['blast', 'rocketBlast'], ['deal', 'endgameDeal']]) {
    assert.notEqual(effects[a].sha256, effects[b].sha256, a + ' and ' + b);
  }
});

test('the real second exercise answers the opponent’s pair of aces with 对二 in the player voice', () => {
  const drill = exercises[1];
  const choice = new Set(drill.hint);
  const { pattern } = check(choice, 1);
  const [first] = drill.hint.map(i => cards[i]);
  const events = [];
  const audio = new CuePlayer(name => events.push(name));
  audio.play(dealSounds(drill.lead));
  audio.tick(1);
  audio.play(playSounds(pattern, first, impact('pair', 2), null, false));
  audio.tick(2);
  assert.deepEqual(events, ['deal', 'vo_cpu_pair_a', 'pair', 'vo_pair_2', 'throw', 'pair']);
  assert.deepEqual(events.filter(s => s.startsWith('vo_')).map(key => lines[key]), ['对尖', '对二']);
  assert.notDeepEqual(clip('vo_cpu_pair_2'), clip('vo_pair_2'));
  assert.deepEqual(dealSounds(drill.lead, true), []);
  assert.equal(check(new Set([0]), 1).ok, false);
});

test('single, pair and triple calls cover all ranks, independent of suit or selection order', () => {
  const calls = new Set();
  for (const [combo, prefix] of [['single', '一张'], ['pair', '对'], ['triple', '三个']]) {
    for (const [i, rank] of ranks.entries()) for (const suit of 'SHDC') {
      const key = callout(combo, rank + suit);
      assert.equal(lines[key], prefix + spoken[i]);
      calls.add(key);
    }
  }
  assert.equal(calls.size, 39);
  assert.equal(lines[callout('single', '大R')], '大王');
  assert.equal(lines[callout('single', '小B')], '小王');
  for (const [combo, name] of Object.entries(names)) {
    if (['single', 'pair', 'triple'].includes(combo)) continue;
    assert.equal(lines[callout(combo, 'KS')], combo === 'rocket' ? '看我的王炸' : name);
  }
  assert.deepEqual(Object.keys(lines).filter(key => key.startsWith('vo_left_')).sort(), ['vo_left_1', 'vo_left_2']);
  assert.equal(lines.vo_left_2, '我只剩两张牌了');
  assert.equal(lines.vo_left_1, '我就剩一张牌了');
});

test('every announced hand leaves time for its actual clip before a low-card call', () => {
  const found = new Set();
  for (const type of Object.keys(names)) {
    const hand = type === 'single' ? [...cards, '大R', '小B'] : cards;
    for (const card of hand) for (const reduced of [true, false]) {
      const hit = impact(animation(type), 8);
      const cues = playSounds(type, card, hit, 'two', reduced, true);
      const key = cues[0].name;
      found.add(key);
      assert.equal(cues[0].at, 0);
      assert.equal(cues.at(-1).name, 'vo_left_2');
      assert.ok(cues.every((cue, i) => !i || cue.at >= cues[i - 1].at));
      assert.ok(alertTime(type, reduced ? 0 : hit) >= seconds(key) + .07, key);
    }
  }
  for (const drill of exercises) for (const cue of dealSounds(drill.lead)) {
    if (cue.name.startsWith('vo_')) found.add(cue.name);
  }
  assert.deepEqual([...found].sort(), Object.keys(lines).filter(key => !key.startsWith('vo_left_')).sort());
});

test('voice and effects can be muted independently, including mid-flight and reduced motion', () => {
  for (const reduced of [false, true]) {
    const played = [];
    const audio = new CuePlayer(name => played.push(name));
    const cues = playSounds('bomb', 'KH', .705, 'two', reduced);
    audio.play(cues, true, false);
    audio.tick(2);
    assert.deepEqual(played.splice(0), ['vo_bomb', 'vo_left_2']);
    audio.play(cues, false, true);
    for (let i = 0; i < 100; i++) audio.tick(.02);
    assert.deepEqual(played.splice(0), reduced ? ['alert', 'blast'] : ['alert', 'throw', 'fuse', 'blast']);
    audio.play(cues, false, false);
    audio.tick(2);
    assert.deepEqual(played, []);
    audio.play(cues);
    audio.mute(true);
    audio.tick(2);
    assert.ok(played.includes('stopVoice') && played.includes('blast') && !played.includes('vo_left_2'));
    played.length = 0;
    audio.play(cues);
    audio.mute(false);
    audio.tick(2);
    assert.ok(played.includes('stopEffects') && played.includes('vo_left_2'));
  }
});

test('replacement recordings can delay a low-card call without moving the impact', () => {
  for (const reduced of [false, true]) {
    const hit = impact('rocket', 2);
    const cues = playSounds('rocket', '大R', hit, 'one', reduced, false, 1.63);
    assert.equal(cues.find(cue => cue.name === 'rocketBlast').at, reduced ? 0 : hit);
    assert.equal(cues.at(-1).name, 'vo_left_1');
    assert.equal(cues.at(-1).at, 1.7);
  }
});

test('a rapid follow-up never reports an obsolete count over a new card or after going out', () => {
  const calls = [];
  const audio = new CuePlayer(name => calls.push(name));
  const counts = new CountAlert(4);
  for (const [combo, card, left] of [['pair', '9D', 2], ['single', 'AS', 1], ['single', '2H', 0]]) {
    audio.play(playSounds(combo, card, .31, counts.commit(left), true), true, false);
    audio.tick(.21);
  }
  audio.tick(5);
  assert.deepEqual(calls, ['vo_pair_9', 'vo_single_a', 'vo_single_2']);
});

test('Android export binds every offline recording to a distinct resource and duration', t => {
  const app = mkdtempSync(join(tmpdir(), 'rongxia-audio-'));
  t.after(() => rmSync(app, { recursive: true, force: true }));
  installAudio(app);
  const source = readFileSync(join(app, 'src/com/cocos/game/AudioBank.kt'), 'utf8');
  const raw = join(app, 'res/raw');
  assert.equal(readdirSync(raw).length, 74);
  assert.equal(Object.keys(lines).length, 57);
  const signals = new Set();
  for (const key of Object.keys(lines)) {
    const data = clip(key);
    assert.deepEqual(readFileSync(join(raw, key + '.wav')), data);
    assert.ok(source.includes('"' + key + '" to AudioClip(R.raw.' + key + ', ' + Math.ceil(seconds(key) * 1000) + ')'));
    let peak = 0, energy = 0;
    for (let i = 44; i < data.length; i += 2) {
      const sample = data.readInt16LE(i) / 32768;
      peak = Math.max(peak, Math.abs(sample));
      energy += sample * sample;
    }
    const rms = Math.sqrt(energy / ((data.length - 44) / 2));
    assert.ok(seconds(key) > .35 && seconds(key) < 1.6 && peak < .95 && rms > .12 && rms < .20, key);
    signals.add(data.toString('base64'));
  }
  assert.equal(signals.size, Object.keys(lines).length);
});
