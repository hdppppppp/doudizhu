import test from 'node:test';
import assert from 'node:assert/strict';
import { cards, check, exercises, gap, start, cardWidth, cardHeight } from '../client/assets/Hand.ts';
import { kitty, trickWidth, trickHeight } from '../client/assets/CardLayout.ts';
import { center, dealCard, dealDuration, dealtCount, dealSeat, dealStart, dealTiming, flight, handX, handY, impact, MotionClock, pickupCard, pickupDuration, pose, projectile, seatY, stagger, tableX, tableY, travel } from '../client/assets/Motion.ts';

const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' != ' + b);

test('deals reach every hand slot at 30/60/120 Hz with a separate final spread', () => {
  for (const count of [1, 6, 17, 20]) for (const distance of [54, 64]) {
    assert.ok(dealDuration(count) < 1.5);
    for (let i = 0; i < count; i++) {
      const p = pose();
      dealCard(p, i, count, distance, dealStart(i));
      close(p.x, center); close(p.y, tableY); close(p.face, 0);
      for (const hz of [30, 60, 120]) {
        for (let seconds = dealStart(i); seconds < dealDuration(count); seconds += 1 / hz) {
          dealCard(p, i, count, distance, seconds);
          assert.ok(p.x >= 0 && p.x <= 1280 && p.y > 197 && p.y <= handY);
          assert.ok(p.scale >= .34 && p.scale <= 1 && p.face >= 0 && p.face <= 1);
        }
        dealCard(p, i, count, distance, dealDuration(count));
        close(p.x, handX(i, count, distance)); close(p.y, handY);
        close(p.angle, 0); close(p.scale, 1); close(p.face, 1);
      }
    }
  }
});

test('opponents receive alternating card backs and their counts advance only on arrival', () => {
  const p = pose();
  assert.ok(dealStart(0) < dealStart(0, 0) && dealStart(0, 0) < dealStart(0, 1));
  assert.ok(dealStart(0, 1) < dealStart(1));
  for (const side of [0, 1]) {
    assert.equal(dealtCount(0, 17, side), 0);
    for (let i = 0; i < 17; i++) {
      const arrival = dealStart(i, side) + dealTiming.flight;
      assert.equal(dealtCount(arrival - .001, 17, side), i);
      assert.equal(dealtCount(arrival, 17, side), i + 1);
      dealSeat(p, side, i, arrival);
      close(p.x, side === 0 ? 176 : 1104); close(p.y, 252);
    }
    assert.equal(dealtCount(50, 17, side), 17);
  }
});

test('all three landlord cards travel from the kitty into their sorted positions', () => {
  const p = pose();
  for (let i = 0; i < 3; i++) {
    const sourceX = 600 + 40 * i, targetX = handX(i * 7, 20, 54);
    pickupCard(p, i, sourceX, targetX, 44, i * .06);
    close(p.x, sourceX); close(p.y, 44);
    pickupCard(p, i, sourceX, targetX, 44, pickupDuration);
    close(p.x, targetX); close(p.y, handY); close(p.angle, 0); close(p.scale, 1);
  }
});

for (const [round, exercise] of exercises.entries()) {
  const selections = new Set(exercise.hint);
  const { pattern } = check(selections, round);
  test(pattern + ' launches from real cards and settles upright at 30/60/120 Hz', () => {
    assert.equal(pattern, ['straight', 'pair', 'bomb'][round]);
    assert.equal(check(new Set([3, 4, 5, 6]), round).pattern, 'bomb');
    const n = selections.size;
    const x = exercise.hint.map(id => start + cardWidth / 2 + id * gap);
    for (let i = 0; i < n; i++) {
      const p = pose();
      for (const lift of [0, 12, 24]) {
        const y = handY - lift;
        flight(p, pattern, i, n, x[i], y, 0);
        assert.equal(p.x, x[i]);
        assert.equal(p.y, y);
        assert.equal(p.scale, 1);
        assert.equal(p.face, 0);
        close(p.angle, 0);
        close(handX(exercise.hint[i], cards.length, gap), x[i]);
        for (const hz of [30, 60, 120]) {
          let lastFace = 0;
          for (let t = 0; t < 1; t += 1 / hz) {
            flight(p, pattern, i, n, x[i], y, t - stagger(pattern, i));
            assert.ok(p.y <= handY && p.x >= 70 && p.x <= 1210);
            const radians = p.angle * Math.PI / 180;
            const halfHeight = (cardHeight + (trickHeight - cardHeight) * p.face) / 2 * Math.cos(radians)
              + (cardWidth + (trickWidth - cardWidth) * p.face) / 2 * Math.abs(Math.sin(radians));
            assert.ok(p.y - p.scale * halfHeight >= Math.max(kitty.y, kitty.practiceY) + kitty.panelHeight / 2 + 16,
              'card corners clear the kitty in both practice and live layouts');
            assert.ok(p.scale >= .9 && p.scale <= 1.22);
            assert.ok(p.face >= lastFace && p.face <= 1);
            lastFace = p.face;
          }
          close(p.x, tableX(i, n));
          close(p.y, tableY);
          close(p.angle, 0);
          close(p.scale, 1);
          assert.equal(p.face, 1);
        }
      }
    }
    assert.ok(impact(pattern, n) >= travel[pattern] && impact(pattern, n) < (pattern === 'bomb' ? .75 : .4));
    close(tableX(0, n) + tableX(n - 1, n), center * 2);
  });

  test(pattern + ' removes only played cards and recenters the rest at the same spacing', () => {
    const rest = cards.filter((_, i) => !selections.has(i));
    assert.equal(rest.length, [15, 18, 16][round]);
    const xs = rest.map((_, i) => handX(i, rest.length, gap));
    for (let i = 1; i < xs.length; i++) close(xs[i] - xs[i - 1], gap);
    close(xs[0] + xs.at(-1), center * 2);
  });
}

test('bomb and rocket reach the announced impact point, including off-center throws', () => {
  for (const rocket of [false, true]) for (const x of [148, 384, 640, 785, 1138]) {
    const p = pose();
    const hit = impact(rocket ? 'rocket' : 'bomb', 2);
    projectile(p, x, .101, rocket);
    close(p.x, x);
    close(p.y, handY - 60);
    let highest = p.y;
    for (let time = .101; time < hit; time += .001) {
      projectile(p, x, time, rocket);
      highest = Math.min(highest, p.y);
      assert.ok(p.y - 77 * p.scale > Math.max(kitty.y, kitty.practiceY) + kitty.panelHeight / 2 + 16);
      assert.ok(p.x > 80 && p.x < 1200);
    }
    assert.ok(highest < tableY);
    projectile(p, x, hit, rocket);
    close(p.x, center);
    close(p.y, tableY);
    close(p.face, 0);
  }
});

test('both opponents throw their cards and bombs from their own seat, clear of the kitty', () => {
  const p = pose();
  for (const x of [center - 422, center + 422]) for (const rocket of [false, true]) {
    const kind = rocket ? 'rocket' : 'bomb', count = rocket ? 2 : 4;
    const end = impact(kind, count);
    projectile(p, x, .101, rocket, true);
    close(p.x, x);
    close(p.y, seatY);
    for (let t = 0; t <= end; t += .005) {
      projectile(p, x, t, rocket, true);
      assert.ok(p.y - 77 * p.scale > 197);
      for (let i = 0; i < count; i++) {
        flight(p, kind, i, count, x, seatY, t, true);
        assert.ok(p.y - 60 * p.scale > 197);
        assert.equal(p.face, 1);
        if (t === 0) { close(p.x, x); close(p.y, seatY); }
        if (t > travel[kind] + .11) { close(p.x, tableX(i, count)); close(p.y, tableY); }
      }
    }
    projectile(p, x, end, rocket, true);
    close(p.x, center);
    close(p.y, tableY);
  }
});

test('retarget, interrupt, replay, skip delayed tracks and drop stale results', () => {
  const clock = new MotionClock(), card = {}, second = {};
  const values = [];
  clock.play(card, .5, t => values.push(t));
  clock.tick(.1);
  clock.play(card, .2, t => values.push(t * 2), .08);
  clock.tick(.04);
  clock.tick(.14);
  clock.finish();
  clock.tick(2);
  assert.deepEqual(values, [0, .2, 0, 1, 2]);
  clock.play(second, .4, t => values.push(t + 3));
  clock.clear();
  clock.tick(.6);
  assert.equal(values.at(-1), 3);
  clock.reduced = true;
  clock.play(card, .4, (t, s) => values.push(t, s), 1);
  assert.deepEqual(values.slice(-2), [1, .4]);
});

test('a dropped frame lands once even when it skips the full flight', () => {
  const clock = new MotionClock();
  let landings = 0;
  clock.play({}, .5, t => { if (t === 1) landings++; });
  clock.tick(.016);
  clock.tick(1.4);
  clock.tick(.02);
  clock.finish();
  assert.equal(landings, 1);
});
