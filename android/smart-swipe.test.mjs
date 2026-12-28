import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { cards, drag, exercises } from '../client/assets/Hand.ts';
import { beats, identify } from '../backend/src/game/cards.ts';

// CI copies the server's cards.ts into the Cocos assets via ci/local-game.mjs.
const source = new URL('../client/assets/SmartSwipe.ts', import.meta.url);
const hook = registerHooks({
  resolve(specifier, context, resolve) {
    if (context.parentURL === source.href && specifier === './cards') {
      return { shortCircuit: true, url: new URL('../backend/src/game/cards.ts', import.meta.url).href };
    }
    return resolve(specifier, context);
  },
});
const { smartSwipe } = await import(source.href);
hook.deregister();

const straight = exercises[0].lead;
const pairs = ['6D', '6C', '5D', '5C', '4D', '4C'];
const range = (from, to) => drag(new Set(), from, to);
const swipe = (hand, from, to, target = straight) =>
  smartSwipe(hand, range(from, to), target, Math.sign(to - from));

test('the first drill extends 8765 with a 4 or a 9 according to the release direction', () => {
  assert.deepEqual(swipe(cards, 12, 15), range(12, 16));
  assert.deepEqual(swipe(cards, 15, 12), range(11, 15));
  assert.deepEqual(swipe(cards, 12, 16), range(12, 16));
  const duplicate = ['8C', '7C', '6C', '5C', '5D', '4C'];
  assert.deepEqual(swipe(duplicate, 0, 3), new Set([0, 1, 2, 3, 5]));
});

test('trim the extra 4 in 876544, retaining the physical card touched first', () => {
  const chosen = range(12, 17);
  assert.deepEqual(smartSwipe(cards, chosen, straight, 1), range(12, 16));
  assert.deepEqual(smartSwipe(cards, chosen, straight, -1), new Set([12, 13, 14, 15, 17]));
  assert.deepEqual(chosen, range(12, 17));
});

test('consecutive pairs complete a partial pair and trim a third copy', () => {
  const hand = ['7S', '7H', '6S', '6H', '5S', '5H'];
  assert.deepEqual(swipe(hand, 0, 4, pairs), range(0, 5));
  assert.deepEqual(swipe(hand, 5, 1, pairs), range(0, 5));
  assert.deepEqual(swipe(hand, 1, 5, pairs), range(1, 5)); // No correction behind the start.
  const extra = ['8S', '8H', '7S', '7H', '7D', '6S', '6H'];
  assert.deepEqual(swipe(extra, 0, 6, pairs), new Set([0, 1, 2, 3, 5, 6]));
  assert.deepEqual(swipe(extra, 6, 0, pairs), new Set([0, 1, 3, 4, 5, 6]));
});

test('preserve manual choices, ambiguous cuts, invalid replies and non-run targets', () => {
  const chosen = range(12, 15);
  for (const direction of [0, 2, NaN]) {
    assert.deepEqual(smartSwipe(cards, chosen, straight, direction), chosen);
  }
  for (const target of [null, [], ['3S'], ['3H', '3S'], ['3S', '3H', '3D', '4C', '4D']]) {
    assert.deepEqual(smartSwipe(cards, chosen, target, 1), chosen);
  }
  for (const choice of [new Set([12]), range(12, 14), new Set([11, 12, 13, 15]), range(17, 20)]) {
    assert.deepEqual(smartSwipe(cards, choice, straight, 1), choice);
  }
  assert.deepEqual(swipe(cards, 11, 16), range(11, 16)); // 987654 could trim either end.
  assert.deepEqual(swipe(cards, 13, 16), range(13, 16)); // Equal rank does not beat 76543.
  const noReply = ['8C', '7C', '6C', '5C', '3C', '4C'];
  assert.deepEqual(swipe(noReply, 0, 3), range(0, 3)); // Never jump an unrelated card.
  assert.deepEqual(swipe(['2S', 'AS', 'KS', 'QS', 'JS'], 4, 1), range(1, 4));
  assert.deepEqual(swipe(['大R', '小B', 'AS', 'KS', 'QS', 'JS'], 5, 2), range(2, 5));
});

test('a correction never adds a card from a bomb or suggests splitting a touched bomb', () => {
  const bomb = ['9S', '9H', '9C', '9D', '8C', '7C', '6C', '5C'];
  assert.deepEqual(swipe(bomb, 7, 4), range(4, 7));
  assert.deepEqual(swipe(bomb, 7, 2), range(2, 7));
  assert.deepEqual(swipe(bomb, 3, 6), range(3, 6));
});

test('every corrected range in either direction changes one card and beats the actual lead', () => {
  const hand = ['AS', 'AH', 'KS', 'KH', 'QS', 'QH', 'JS', 'JH', '10S', '10H',
    '9S', '9H', '8S', '8H', '7S', '7H', '6S', '6H', '5S', '5H'];
  const trials = [[cards, straight], [hand, pairs], [hand, ['8D', '8C', '7D', '7C', ...pairs]]];
  let corrections = 0;
  for (const [deck, target] of trials) {
    const lead = identify(target);
    for (let i = 0; i < deck.length; i++) for (let j = 0; j < deck.length; j++) {
      const input = range(i, j);
      const answer = swipe(deck, i, j, target);
      const changed = deck.filter((_, index) => input.has(index) !== answer.has(index));
      if (changed.length === 0) continue;
      corrections++;
      assert.equal(changed.length, 1);
      const reply = identify(Array.from(answer, k => deck[k]), lead);
      assert.equal(reply.type, lead.type);
      assert.ok(beats(reply, lead));
      assert.deepEqual(smartSwipe(deck, answer, target, Math.sign(j - i)), answer);
    }
  }
  assert.ok(corrections > 0);
});
