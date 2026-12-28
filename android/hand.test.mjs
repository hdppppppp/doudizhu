import test from 'node:test';
import assert from 'node:assert/strict';
import { cards, cardAt, cardWidth, check, drag, exercises, gap, HandStroke, start } from '../client/assets/Hand.ts';

test('the exposed corner of every card and the right edge of the hand', () => {
  assert.equal(cards.length, 20);
  assert.equal(new Set(cards).size, cards.length);
  assert.equal(cardAt(start - 1), -1);
  for (const i of cards.keys()) {
    const x = start + i * gap;
    assert.equal(cardAt(x), i);
    assert.equal(cardAt(x + gap - 1), i);
  }
  assert.equal(cardAt(start + 19 * gap + cardWidth - 1), 19);
  assert.equal(cardAt(start + 19 * gap + cardWidth), -1);
});

test('drag fills skipped events in either direction and restores the previous selection', () => {
  const before = new Set([1, 15]);
  assert.deepEqual(drag(before, 3, 6), new Set([1, 3, 4, 5, 6, 15]));
  assert.deepEqual(drag(before, 6, 3), new Set([1, 3, 4, 5, 6, 15]));
  assert.deepEqual(drag(before, 3, 4), new Set([1, 3, 4, 15]));
  assert.deepEqual(drag(before, 1, 16), new Set());
  assert.deepEqual(before, new Set([1, 15]));
});

test('a swipe may snap only on a fresh one-way selection, never after reversing or deselecting', () => {
  const stroke = new HandStroke(3, 12, new Set());
  assert.deepEqual(stroke.to(12), new Set([12]));
  assert.equal(stroke.correctionDirection, 0);
  stroke.to(15);
  stroke.to(15);
  assert.equal(stroke.correctionDirection, 1);
  stroke.to(16);
  assert.deepEqual(stroke.to(15), new Set([12, 13, 14, 15]));
  assert.equal(stroke.correctionDirection, 0);
  stroke.to(17);
  assert.equal(stroke.correctionDirection, 0);
  const left = new HandStroke(4, 15, new Set());
  left.to(12);
  assert.equal(left.correctionDirection, -1);
  const before = new Set([11, 12, 13, 14, 15, 16]);
  const cancel = new HandStroke(5, 12, before);
  assert.deepEqual(cancel.to(15), new Set([11, 16]));
  assert.equal(cancel.correctionDirection, 0);
  assert.deepEqual(cancel.before, before);
  const manual = new HandStroke(6, 12, new Set([4]));
  assert.deepEqual(manual.to(15), new Set([4, 12, 13, 14, 15]));
  assert.equal(manual.correctionDirection, 0);
});

test('each exercise has a real, disjoint lead, a legal hint and a useful rejection', () => {
  for (const [index, exercise] of exercises.entries()) {
    assert.equal(new Set([...cards, ...exercise.lead]).size, cards.length + exercise.lead.length);
    assert.equal(check(new Set(exercise.hint), index).ok, true);
    assert.equal(check(new Set(), index).ok, false);
    assert.equal(check(new Set([0]), index).ok, false);
  }
});

test('reject short and low straights, sequences through two and smaller pairs', () => {
  for (const ids of [[13, 14, 15, 16, 18], [12, 13, 14, 15], [0, 2, 3, 7, 9], [13, 14, 15, 16, 17]]) {
    assert.equal(check(new Set(ids), 0).ok, false);
  }
  assert.equal(check(new Set([3, 4]), 1).ok, false);
  assert.equal(check(new Set([0, 1]), 2).ok, false);
  for (const index of exercises.keys()) assert.equal(check(new Set([3, 4, 5, 6]), index).ok, true);
});
