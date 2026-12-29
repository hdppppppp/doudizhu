import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { cardAt, gap, handStart } from '../client/assets/Hand.ts';
import { CountAlert, CuePlayer, animation, callout, landing, playSounds } from '../client/assets/Effects.ts';
import { finishingHand, freeHand, identify, names, practiceHint, practicePlay } from '../client/assets/Practice.ts';
import { impact } from '../client/assets/Motion.ts';

const examples = {
  single: [2], pair: [4, 5], triple: [4, 5, 6], tripleSingle: [4, 5, 6, 3],
  triplePair: [4, 5, 6, 8, 9], straight: [18, 16, 14, 11, 9],
  pairs: [16, 17, 14, 13, 10, 11], plane: [10, 11, 12, 13, 14, 15],
  planeSingles: [10, 11, 12, 13, 14, 15, 7, 8], planePairs: [10, 11, 12, 13, 14, 15, 8, 9, 16, 17],
  fourSingles: [4, 5, 6, 7, 2, 3], fourPairs: [4, 5, 6, 7, 8, 9, 16, 17],
  bomb: [4, 5, 6, 7], rocket: [0, 1],
};

test('all 14 practice combinations play their own landing family on the right frame', () => {
  assert.deepEqual(Object.keys(examples).sort(), Object.keys(names).sort());
  assert.equal(new Set(freeHand).size, 20);
  for (const [type, ids] of Object.entries(examples)) {
    const selection = new Set(ids);
    const result = practicePlay(freeHand, selection, false);
    assert.equal(result.type, type);
    assert.equal(result.remaining.length, 20 - ids.length);
    assert.equal(identify(ids.map(id => freeHand[id]).reverse()), type);
    const time = impact(animation(type), ids.length);
    const card = freeHand[ids[0]];
    const cues = playSounds(type, card, time, null, false);
    const voice = { at: 0, name: callout(type, card) };
    assert.deepEqual(cues[0], voice);
    assert.equal(cues[1].name, 'throw');
    assert.deepEqual(cues.at(-1), { at: time, name: landing[type] });
    assert.deepEqual(playSounds(type, card, time, null, true), [voice, { at: 0, name: landing[type] }]);
  }
});

test('reject invalid cards, a second use of the same card, big jokers as wings, and illegal runs', () => {
  for (const cards of [
    [], ['3S', '3S'], ['3S', '4S'], ['0X'], ['3D', '3C', '3H', '3S', '大R', '小B'],
    ['JS', 'QS', 'KS', 'AS', '2S'], ['8H', '8S', '9H', '9C'],
    ['3C','3S','3D','4S','4D','4C','3H','5D'],
  ]) assert.equal(identify(cards), null);
  assert.ok(practicePlay(finishingHand, new Set([0]), true).error);
  assert.ok(practicePlay(finishingHand, new Set(), true).error);
});

test('6 → 2 → 1 → 0 is a real playable sequence with exactly two audible warnings', () => {
  let hand = finishingHand;
  const alerts = new CountAlert(hand.length);
  const actual = [];
  for (const [type, count] of [['bomb', 2], ['single', 1], ['single', 0]]) {
    const picked = practiceHint(hand, true);
    for (const i of picked) assert.equal(cardAt(handStart(hand.length) + i * gap + 4, hand.length), i);
    const result = practicePlay(hand, new Set(picked), true);
    assert.equal(result.type, type);
    const firstCard = hand[picked[0]];
    hand = result.remaining;
    assert.equal(hand.length, count);
    const hit = impact(animation(type), picked.length);
    const cues = playSounds(type, firstCard, hit, alerts.commit(count), false, count > 0);
    const player = new CuePlayer(sound => actual.push(sound));
    player.play(cues);
    for (let i = 0; i < 110; i++) player.tick(1/60);
    assert.equal(alerts.commit(count), null);
  }
  assert.deepEqual(actual, [
    'vo_bomb', 'alert', 'throw', 'fuse', 'blast', 'pass', 'vo_left_2',
    'vo_single_a', 'alert', 'throw', 'single', 'pass', 'vo_left_1',
    'vo_single_2', 'throw', 'single',
  ]);
  assert.equal(cardAt(640, 0), -1);
});

test('no alerts on 3+, initial snapshots, retries, skipped counts, replays, new seats or 0', () => {
  for (let n = 20; n >= 1; n--) {
    for (let m = n; m >= 0; m--) {
      const counter = new CountAlert(n);
      assert.equal(counter.commit(m, true), null);
      assert.equal(counter.commit(m), n === m ? null : m === 1 ? 'one' : m === 2 ? 'two' : null);
      assert.equal(counter.commit(m), null);
      assert.equal(counter.commit(n), null);
    }
  }
});

test('muting or pausing cancels later warnings. A long frame skips a stale fuse', () => {
  const played = [];
  const player = new CuePlayer(sound => played.push(sound));
  player.play(playSounds('bomb', 'KC', .705, 'two', false));
  player.tick(.112);
  player.clear();
  player.tick(2);
  assert.deepEqual(played, ['vo_bomb', 'alert', 'throw', 'fuse', 'stop']);
  player.play(playSounds('bomb', 'KC', .705, null, false));
  player.tick(.75);
  assert.deepEqual(played.slice(-2), ['throw', 'blast']);
  player.play(playSounds('single', '2H', .252, 'one', true));
  assert.equal(played.at(-1), 'single');
  player.tick(.80);
  assert.equal(played.at(-1), 'single');
  player.tick(.20);
  assert.equal(played.at(-1), 'vo_left_1');
});

test('free-practice hints always finish and all sounds are packaged offline', () => {
  let hand = freeHand;
  for (let i = 0; i < 20 && hand.length; i++) {
    const pick = practiceHint(hand, false);
    const result = practicePlay(hand, new Set(pick), false);
    assert.ok(result.type);
    hand = result.remaining;
  }
  assert.deepEqual(hand, []);
  const files = readdirSync('client/android/sfx').filter(f => f.endsWith('.wav'));
  // The stock build shares one impact recording. The optional skin may
  // provide distinct bomb and rocket impact files.
  const samples = new Set([...Object.values(landing).map(id => id === 'rocketBlast' ? 'blast' : id),
    'pick', 'drop', 'throw', 'invalid', 'deal', 'pass', 'fuse', 'rocket']);
  assert.equal(files.length, samples.size);
  for (const id of samples) {
    const name = 'rx_' + id + '.wav';
    assert.ok(files.includes(name));
    const data = readFileSync('client/android/sfx/' + name);
    assert.equal(data.subarray(0, 4).toString(), 'RIFF');
    assert.equal(data.readUInt32LE(24), 32000);
    assert.equal(data.readUInt16LE(22), 1);
    assert.equal(data.readUInt16LE(34), 16);
    assert.ok(data.length < 64044 && data.length > 1000);
    let peak = 0;
    for (let i = 44; i < data.length; i += 2) peak = Math.max(peak, Math.abs(data.readInt16LE(i)));
    assert.ok(peak > 7000 && peak < 30000, name + ' has signal and headroom');
  }
});
