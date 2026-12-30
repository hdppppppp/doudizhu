import test from 'node:test';
import assert from 'node:assert/strict';
import { cards, cardAt, cardHeight, cardWidth, check, drag, exercises, gap, handSpacing, handStart, HandStroke, start } from '../client/assets/Hand.ts';
import { handFace, kitty, kittyFace, kittyX, recorder, remainingPositions, remainingTray, trickFace, trickWidth } from '../client/assets/CardLayout.ts';
import { handX, handY, tableSpacing } from '../client/assets/Motion.ts';
import { actionY } from '../client/assets/TablePresentation.ts';

test('up to twenty unplayed cards fit beside each avatar without crossing the score, button or player hand', () => {
  for (const side of [0, 1]) {
    const x = remainingTray.centers[side];
    const left = x - remainingTray.width / 2, right = x + remainingTray.width / 2;
    assert.ok(left > (side === 0 ? 210 : 640));
    assert.ok(right < (side === 0 ? 640 : 1070));
    for (let count = 0; count <= 20; count++) {
      const positions = remainingPositions(count, side);
      assert.equal(positions.length, count);
      for (const card of positions) {
        assert.ok(card.x - kitty.width / 2 > left && card.x + kitty.width / 2 < right);
        assert.ok(card.y - kitty.height / 2 >= 194 && card.y + kitty.height / 2 < 343);
        assert.ok(card.y + kitty.height / 2 < 372 - 16);
      }
      for (let i = 1; i < count; i++) {
        if (positions[i].y !== positions[i - 1].y) continue;
        assert.ok(positions[i].x - kitty.width / 2 >= positions[i - 1].x + kittyFace.rank[0] + kittyFace.rank[2] / 2);
      }
    }
  }
});

test('every exposed rank stays tappable from one to twenty cards across landscape sizes', () => {
  for (const width of [1280, 1330, 1440, 1560, 1600, 1680]) {
    const spacing = handSpacing(width);
    for (let count = 1; count <= 20; count++) {
      const left = handStart(count, spacing);
      assert.ok(left - (1280 - width) / 2 >= 50);
      assert.equal(cardAt(left - 1, count, spacing), -1);
      assert.equal(cardAt(1280 - left - 1, count, spacing), count - 1);
      assert.equal(cardAt(1280 - left, count, spacing), -1);
      for (let i = 0; i < count; i++) {
        const x = handX(i, count, spacing);
        for (const [dx, , w] of [handFace.rank, handFace.suit, handFace.joker]) {
          for (const edge of [-.5, .5]) assert.equal(cardAt(x + dx + w * edge, count, spacing), i);
        }
      }
    }
  }
  assert.ok(handY - cardHeight / 2 - 16 >= actionY + 36 + 4);
  assert.ok(handY + cardHeight / 2 < 690 - 18);
  assert.ok(Math.abs(cardWidth / cardHeight - 157 / 210) < .01);
});

test('compact kitty sits above the trick and shows each index even on overlapping cards', () => {
  assert.ok(kitty.y - kitty.panelHeight / 2 >= 8);
  assert.ok(kitty.y + kitty.panelHeight / 2 <= 80);
  assert.equal(kitty.x, 1280 / 2, 'landlord cards stay at the center of the screen');
  assert.ok(kitty.x - kitty.panelWidth / 2 - (recorder.x + recorder.width / 2) >= 24, 'expanded recorder leaves breathing room beside the centered kitty');
  assert.ok(kitty.x + kitty.panelWidth / 2 < 982, 'kitty clears the exit buttons');
  assert.equal(kittyX(0) + kittyX(2), 1280);
  for (const [face, w, exposed] of [[kittyFace, kitty.width, kitty.spacing], [trickFace, trickWidth, tableSpacing(20)]]) {
    for (const [dx, , width] of [face.rank, face.suit, face.joker]) {
      const center = dx + w / 2;
      assert.ok(center - width / 2 > 0 && center + width / 2 <= exposed);
    }
    assert.ok(face.joker[3] > face.joker[2] * 5);
  }
});

test('compact recorder retains 15 readable columns and a separate touch target on the left', () => {
  const left = recorder.x - recorder.width / 2, right = recorder.x + recorder.width / 2;
  assert.ok(recorder.width <= 400, 'recorder occupies less than one third of the table');
  assert.ok(left - (recorder.buttonX + recorder.buttonWidth / 2) >= 12);
  assert.ok(recorder.buttonWidth * .75 >= 48, 'toggle remains easy to tap at 960 × 540');
  assert.ok(recorder.step * .75 >= 18, 'each rank retains a readable column at device size');
  for (let i = 0; i < 15; i++) {
    const x = recorder.firstX + i * recorder.step;
    assert.ok(x - 11 >= left + 4 && x + 11 <= right - 4, 'two-digit rank and bold count fit inside the recorder');
  }
});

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
