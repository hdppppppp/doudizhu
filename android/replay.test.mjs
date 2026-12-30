import test from 'node:test';
import assert from 'node:assert/strict';
import { readModule, start } from './cocos-fixture.mjs';

const { act, advance, newGame, takeOver } = readModule('client/assets/rules.ts');
const { Replay } = readModule('client/assets/Replay.ts');
const { revealedHands } = readModule('client/assets/Live.ts');
const { settlementRow } = readModule('client/assets/TablePresentation.ts');

function example({ mySeat = 0, redeal = false, forfeit = false, mode = 'friends' } = {}) {
  const game = newGame([false, false, false], 0);
  const snapshots = new Map();
  function save() {
    const { hands, phase, deal, landlord, multiplier, target, bids, doubles } = game;
    snapshots.set(game.replay.steps.length, structuredClone({ hands, phase, deal, landlord, multiplier, bids, doubles,
      target: target && { cards: target.cards, seat: target.seat, type: target.type } }));
  }
  save();
  if (!forfeit) {
    act(game, mySeat, 'reveal', {}, 1);
    save();
    if (redeal) {
      game.props[mySeat].recorder = 1;
      act(game, mySeat, 'use-prop', { prop: 'recorder' }, 2);
      save();
    }
    while (game.phase === 'bid') {
      act(game, game.turn, 'bid', { bid: redeal ? 0 : 1 }, 3);
      save();
    }
    for (const n of [0, 1, 2]) { takeOver(game, n, 4); save(); }
    while (game.phase !== 'settled') { advance(game, game.deadline); save(); }
  }
  const { replay, gameId, winner, scores, spring } = game;
  const record = { gameId, winner, scores, spring, mySeat, mode, roomCode: '016318',
    players: [0, 1, 2].map(i => ({ computer: false, username: '牌友' + i })) };
  if (mode === 'quick' || forfeit) record.economy = { tierId: 'casual', name: '休闲场', baseCoins: 10,
    multiplier: Math.min(64, game.multiplier), reason: forfeit ? 'forfeit' : 'normal', delta: -40, balanceAfter: 10000 };
  return { archive: { record, replay }, snapshots };
}

test('archived decisions reconstruct the engine from every seat, including redeals and backwards seeks', () => {
  for (let i = 0; i < 15; i++) {
    const { archive, snapshots } = example({ mySeat: i % 3, redeal: i % 2 === 0 });
    const replay = new Replay(archive);
    for (const [index, expected] of [...snapshots].reverse()) {
      replay.seek(index);
      const { table } = replay.current;
      const g = table.game;
      for (const key of ['deal', 'phase', 'landlord', 'multiplier', 'target', 'bids', 'doubles']) {
        assert.deepEqual(g[key], expected[key], key + ' at ' + index);
      }
      assert.deepEqual(g.hand, expected.hands[table.mySeat]);
      assert.deepEqual(g.counts, expected.hands.map(h => h.length));
      const shown = revealedHands(table, true);
      assert.equal(shown.length, 2);
      for (const { seat, cards } of shown) assert.deepEqual(cards, expected.hands[seat]);
      assert.equal(g.props, undefined);
      assert.equal(g.recorder, undefined);
    }
    assert.equal(replay.index, 0);
    assert.ok(replay.current.table.seats.every(seat => !seat.computer));
  }
});

test('classic archives preserve the old 64x limit or the new three seat payouts, including after seeking', () => {
  const { archive } = example({ mode: 'quick' });
  const { record, replay } = archive;
  // Use a high multiplier independent of the random deal and asymmetric seat limits.
  for (const step of replay.steps.slice(-2)) step.multiplier = 512;
  const landlord = replay.steps.at(-1).landlord;
  const first = (landlord + 1) % 3, second = (landlord + 2) % 3;
  const sign = record.winner === landlord ? 1 : -1;
  record.mySeat = landlord;
  Object.assign(record.economy, { multiplier: 64, delta: sign * 1280 });
  const legacy = new Replay(archive);
  legacy.seek(legacy.last - 1);
  assert.equal(legacy.current.table.economy.effectiveMultiplier, 64);
  assert.equal(legacy.current.table.economy.settlement, undefined);
  legacy.seek(legacy.last);
  assert.equal(settlementRow(legacy.current.table, first).delta, -sign * 640);
  assert.equal(settlementRow(legacy.current.table, landlord).delta, sign * 1280);
  const openingBalances = [], deltas = [];
  openingBalances[landlord] = 5000;
  openingBalances[first] = 2000;
  openingBalances[second] = 8000;
  deltas[landlord] = sign * 5000;
  deltas[first] = -sign * 2000;
  deltas[second] = -sign * 3000;
  Object.assign(record.economy, { economyVersion: 2, openingBalances, deltas, multiplier: 512, delta: deltas[landlord] });
  const current = new Replay(archive);
  current.seek(current.last);
  assert.equal(current.current.table.economy.multiplierCap, undefined);
  for (const seat of [0, 1, 2]) {
    const row = settlementRow(current.current.table, seat);
    assert.equal(row.opening, openingBalances[seat]);
    assert.equal(row.multiplier, 512);
    assert.equal(row.delta, deltas[seat]);
    assert.equal(row.bankrupt, deltas[seat] === -openingBalances[seat]);
    assert.equal(row.capped, deltas[seat] === openingBalances[seat]);
  }
  assert.match(current.caption, /金豆 [+-]5000/);
  current.seek(current.last - 1);
  assert.equal(current.current.table.economy.effectiveMultiplier, 512);
  assert.equal(current.current.table.economy.settlement, undefined);
});

test('the actual table plays an archive with both hands visible and no game commands, recorder or duplicate result', t => {
  const cc = readModule('cc');
  const invocations = [];
  let pending = '';
  t.mock.method(cc.native.reflection, 'callStaticMethod', (owner, method, signature, ...args) => {
    invocations.push({ owner, method, args });
    if (method === 'pollLobby') { const command = pending; pending = ''; return command; }
    return method === 'animationsEnabled';
  });
  const table = start();
  const { archive } = example({ mySeat: 2, redeal: true, mode: 'offline' });
  pending = 'replay:' + JSON.stringify(archive);
  table.update(.1);
  table.hideLobby();
  const play = table.playback;
  assert.ok(play);
  assert.equal(table.dealing, true);
  assert.equal(table.revealedLayer.children.filter(node => node.name === 'RevealedCard').length, 34);
  const { revealedTray, trickHeight } = readModule('client/assets/CardLayout.ts');
  const { tableY } = readModule('client/assets/Motion.ts');
  const bottom = revealedTray.y + revealedTray.height / 2 - table.revealedLayer.position.y;
  assert.ok(bottom + 12 < tableY - trickHeight / 2, 'clearance between hands and trick');
  invocations.length = 0;
  const command = name => { pending = 'watch:' + name; table.update(.1); };
  table.update(.22);
  command('pause');
  const positions = table.hand.map(c => ({ ...c.node.position }));
  for (let i = 0; i < 60; i++) table.update(.1);
  assert.equal(play.index, 0);
  assert.deepEqual(table.hand.map(c => c.node.position), positions);
  command('next');
  assert.match(table.message.string, /明牌/);
  command('prev');
  assert.equal(play.index, 0);
  command('speed');
  command('speed');
  assert.equal(play.speed, 4);
  command('play');
  const seen = new Set();
  for (let i = 0; play.playing && i < 6000; i++) {
    table.update(1 / 30);
    const { game } = play.current.table;
    seen.add(game.phase);
    assert.equal(table.live.table, undefined);
    assert.equal(table.hand.length, game.hand.length);
    assert.equal(table.settlement.root.active, false);
    assert.equal(table.revealedLayer.activeInHierarchy, true);
    assert.equal(table.hud.recorderFrame.active, false);
    assert.equal(table.hud.recorderIcon.active, false);
    assert.equal(table.buttons.filter(b => b.node.activeInHierarchy).length, 0);
    table.down({}); // Must not even inspect a card touch.
    for (const action of ['play', 'pass', 'next', 'leave', 'use-prop', 'temp', 'hint']) table.choose(action);
  }
  assert.deepEqual([...seen], ['bid', 'double', 'play', 'settled']);
  assert.equal(play.playing, false);
  assert.equal(play.index, play.last);
  assert.equal(table.flightLayer.children.filter(node => node.active).length, play.current.event.cards.length);
  command('play');
  assert.equal(play.index, 0);
  command('5');
  assert.equal(play.index, 5);
  assert.equal(play.playing, false);
  command('play');
  assert.equal(play.playing, true);
  table.pauseTable();
  table.resumeTable();
  for (let i = 0; i < 60; i++) table.update(.1);
  assert.equal(play.index, 5);
  assert.equal(play.playing, false);
  assert.equal(table.live.offline, false);
  command('exit');
  assert.equal(table.playback, undefined);
  assert.equal(table.board.active, true);
  pending = 'lobbyShown';
  table.update(.1);
  assert.equal(table.board.active, false);
  assert.ok(invocations.some(c => c.method === 'showLobby'));
  assert.ok(!invocations.some(c => c.owner.endsWith('/LiveBridge') || c.owner.endsWith('/RecorderBridge') ||
    ['recordOffline', 'confirmPlay', 'confirmCoinLeave'].includes(c.method)));
  const next = readModule('client/assets/Classic.ts');
  table.enterClassic(new next.Classic(), 'round');
  assert.equal(table.hud.recorderFrame.active, true);
  assert.equal(table.hud.back.node.parent.active, true);
  assert.equal(table.revealedLayer.active, false);
});

test('a zero-step forfeit ends at the opening hands, without inventing a winner', () => {
  const { archive } = example({ forfeit: true, mode: 'quick' });
  const replay = new Replay(archive);
  assert.equal(replay.last, 0);
  assert.match(replay.caption, /认输/);
  assert.equal(replay.current.table.game.winner, null);
  replay.tick(2);
  assert.equal(replay.playing, false);
});

test('bad archives cannot strand the user on a half-loaded table', () => {
  const table = start();
  const { archive } = example();
  const bad = structuredClone(archive);
  bad.replay.deals[0].hands[0][0] = 'not a card';
  for (const payload of ['{', JSON.stringify(bad), JSON.stringify({ ...archive, replay: { version: 2 } })]) {
    table.startReplay(payload);
    assert.equal(table.board.active, false);
    assert.equal(table.playback, undefined);
  }
  table.startReplay(JSON.stringify(archive));
  assert.ok(table.playback);
});
