import assert from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, newGame, takeOver, view } from '../src/game';
import { deck, sorted } from '../src/game/cards';

test('private replay captures all redeals, decisions and takeover without leaking live hands', () => {
  const game = newGame([false, false, false], 100);
  game.props![0].recorder = 1; // Saved trial-era game remains replayable.
  const original = structuredClone(game.replay!.deals[0]);
  act(game, 0, 'reveal', {}, 101);
  assert.equal(game.replay!.steps.at(-1)!.event.action, 'reveal');
  assert.equal(game.replay!.steps.at(-1)!.multiplier, 3);
  act(game, 0, 'use-prop', { prop: 'recorder' }, 101);
  while (game.phase === 'bid') act(game, game.turn, 'bid', { bid: 0 }, 102);
  assert.equal(game.deal, 3);
  assert.equal(game.replay!.deals.length, 3);
  assert.deepEqual(game.replay!.deals[0], original);
  for (const deal of game.replay!.deals) {
    assert.deepEqual(deal.hands.map(hand => hand.length), [17, 17, 17]);
    assert.deepEqual(sorted([...deal.hands.flat(), ...deal.kitty]), sorted(deck));
  }
  for (let seat = 0; seat < 3; seat++) {
    assert.equal('replay' in view(game, seat, 103), false);
    takeOver(game, seat, 103);
  }
  advance(game, 86_400_000);
  assert.equal(game.phase, 'settled');
  const replay = game.replay!;
  assert.equal(replay.steps.filter(step => step.event.action === 'takeover').length, 3);
  assert.deepEqual(replay.steps.filter(step => step.event.action !== 'takeover').map(step => step.event), game.events);
  assert.equal(replay.steps.at(-1)!.phase, 'settled');
  assert.equal(replay.steps.at(-1)!.landlord, game.landlord);
  assert.equal(replay.steps.at(-1)!.multiplier, game.multiplier);
  const deal = replay.deals.at(-1)!;
  const hands = deal.hands.map(hand => [...hand]);
  hands[game.landlord!].push(...deal.kitty);
  for (const event of game.events) {
    if (event.deal !== game.deal || !event.cards) continue;
    for (const card of event.cards) {
      const index = hands[event.seat].indexOf(card);
      assert.ok(index >= 0);
      hands[event.seat].splice(index, 1);
    }
  }
  assert.deepEqual(hands.map(sorted), game.hands);
});

test('legacy games complete without an invented replay', () => {
  const game = newGame([true, true, true], 0);
  delete game.replay;
  advance(game, 86_400_000);
  assert.equal(game.phase, 'settled');
  assert.equal(game.replay, undefined);
});
