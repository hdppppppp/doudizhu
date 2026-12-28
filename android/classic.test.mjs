import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { localRules } from '../ci/local-game.mjs';
import { LiveSession } from '../client/assets/Live.ts';

// Resolve the same extensionless imports as Cocos, without writing generated
// files into the project or installing the backend's npm dependencies.
const assets = new URL('../client/assets/', import.meta.url);
const sources = localRules();
const hook = registerHooks({
  resolve(specifier, context, resolve) {
    if (context.parentURL?.startsWith(assets.href) && specifier.startsWith('./')) {
      return { shortCircuit: true, url: new URL(specifier + '.ts', assets).href };
    }
    return resolve(specifier, context);
  },
  load(url, context, load) {
    if (!url.startsWith(assets.href)) return load(url, context);
    const name = url.slice(assets.href.length, -3);
    const source = sources[name] ?? readFileSync(new URL(url), 'utf8');
    return { shortCircuit: true, format: 'module', source: stripTypeScriptTypes(source) };
  },
});
const { Classic } = await import('../client/assets/Classic.ts');
hook.deregister();

test('each offline hand has one human and two computers, hides the kitty and supports restarting', () => {
  const match = new Classic();
  const table = match.table();
  assert.equal(table.mySeat, 0);
  assert.deepEqual(table.seats.map(seat => seat.computer), [false, true, true]);
  assert.deepEqual(table.game.counts, [17, 17, 17]);
  assert.deepEqual(table.game.kitty, []);
  assert.deepEqual(table.game.hint, []);
  assert.equal(new Set(table.game.hand).size, 17);
  assert.equal('hands' in table.game, false);
  table.game.hand.pop();
  assert.equal(match.table().game.hand.length, 17);
  const next = new Classic().table();
  assert.notEqual(next.game.gameId, table.game.gameId);
  assert.equal(next.game.version, 1);
});

test('idle offline games advance on the foreground clock through timeout and settlement', () => {
  const match = new Classic();
  const first = match.table().game;
  assert.equal(first.deadline, first.turn === 0 ? 10000 : 1000);
  assert.equal(match.tick(.5), null);
  const table = match.tick(first.deadline / 1000 - .5);
  assert.equal(table.game.version, 2);
  assert.equal(table.game.events[0].auto, true);
  assert.equal(table.game.events[0].seat, first.turn);
  const end = match.tick(3600).game;
  assert.equal(end.phase, 'settled');
  assert.ok(end.events.every(event => event.auto));
  assert.ok(end.events.some(event => event.seat === 0 && event.action !== 'bid'));
  assert.equal(match.tick(10), null);
  assert.equal(match.move('pass', {}), 'GAME_OVER');
});

test('one human can bid, play and pass to settlement using the same snapshots, hints and animations as live play', t => {
  let seed = 7;
  t.mock.method(Math, 'random', () => (seed = seed * 16807 % 2147483647) / 2147483647);
  const outcomes = new Set();
  for (let i = 0; i < 100; ++i) {
    const match = new Classic();
    const live = new LiveSession();
    let table = match.table();
    assert.equal(live.accept(table, match.now).deal, true);
    while (table.game.phase !== 'settled') {
      const g = table.game;
      assert.ok(g.version < 180, 'game must terminate');
      if (g.turn !== 0) {
        assert.equal(match.move('pass', {}), 'NOT_YOUR_TURN');
        table = match.tick((g.deadline - match.now) / 1000);
      } else if (g.phase === 'bid') {
        assert.equal(match.move('bid', { bid: 4 }), 'INVALID_BID');
        table = match.move('bid', { bid: i % 2 ? 0 : 3 });
        outcomes.add('bid');
      } else if (g.hint.length) {
        if (!g.target) assert.equal(match.move('pass', {}), 'CANNOT_PASS');
        assert.equal(match.move('play', { cards: [g.hand[0], g.hand[0]] }), 'INVALID_CARDS');
        table = match.move('play', { cards: g.hint });
        assert.equal(table.game.hand.length, g.hand.length - g.hint.length);
        outcomes.add('play');
      } else {
        assert.ok(g.target);
        table = match.move('pass', {});
        outcomes.add('pass');
      }
      const change = live.accept(table, match.now);
      assert.equal(table.game.version, g.version + 1);
      if (!change.deal) {
        assert.equal(change.event.seat, g.turn);
        assert.equal(change.event.auto, g.turn !== 0);
      }
    }
    const { game } = table;
    outcomes.add(game.landlord === 0 ? 'landlord' : 'farmer');
    assert.equal(game.kitty.length, 3);
    assert.equal(game.counts[game.winner], 0);
    assert.equal(game.scores.reduce((a, b) => a + b), 0);
    assert.equal(Math.abs(game.scores[0]), game.highBid * game.multiplier * (game.landlord === 0 ? 2 : 1));
  }
  assert.deepEqual(outcomes, new Set(['bid', 'play', 'pass', 'landlord', 'farmer']));
});
