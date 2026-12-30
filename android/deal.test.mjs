import test from 'node:test';
import assert from 'node:assert/strict';
import { start, readModule } from './cocos-fixture.mjs';
import { center, handX, handY } from '../client/assets/Motion.ts';

function begin(table) {
  table.startClassic();
  if (table.pendingClassic) table.enterClassic(table.pendingClassic, 'none');
}

function settled(table, count) {
  assert.equal(table.hand.length, count);
  assert.equal(table.dealing, false);
  assert.equal(table.dealLayer.active, false);
  table.hand.forEach((card, i) => {
    assert.equal(card.node.active, true);
    assert.ok(Math.abs(card.node.position.x - (handX(i, count, table.spacing) - center)) < 1e-6);
    assert.equal(card.node.position.y, 360 - handY);
    assert.equal(card.node.scale.x, 1);
    assert.equal(card.node.angle, 0);
    assert.equal(card.paper.active, true);
    assert.equal(card.back?.active ?? false, false);
  });
}

test('actual table deals into stable slots at 30/60/120 Hz and reuses opponent carriers', () => {
  for (const hz of [30, 60, 120]) {
    const table = start();
    begin(table);
    assert.equal(table.dealing, true);
    assert.equal(table.hand.filter(card => card.node.active).length, 0);
    let most = 0;
    for (let i = 0; i < hz * 1.5; i++) {
      table.update(1 / hz);
      most = Math.max(most, table.dealBacks.filter(node => node.activeInHierarchy).length);
    }
    settled(table, 17);
    assert.ok(most > 0 && most <= 14);
    const carriers = [...table.dealBacks];
    begin(table);
    table.clock.tick(.3);
    table.clock.finish();
    settled(table, 17);
    assert.deepEqual(table.dealBacks, carriers);
  }
});

test('an early return holds the deal until the lobby is opaque, then clears it for the next game', t => {
  let command = '';
  const calls = [];
  t.mock.method(readModule('cc').native.reflection, 'callStaticMethod', (_, method) => {
    calls.push(method);
    if (method === 'pollLobby') { const value = command; command = ''; return value; }
    return method === 'animationsEnabled';
  });
  const table = start();
  table.clock.reduced = true;
  begin(table);
  settled(table, 17);
  table.clock.reduced = false;
  table.startPractice('practice');
  table.clock.tick(.25);
  const positions = table.hand.map(card => ({ ...card.node.position }));
  table.returnToLobby();
  table.returnToLobby();
  table.down({}); // A partially covered board must not inspect the touch.
  for (let i = 0; i < 60; i++) table.update(1 / 60);
  assert.equal(calls.filter(method => method === 'showLobby').length, 1);
  assert.equal(table.board.active, true);
  assert.equal(table.dealLayer.activeInHierarchy, true);
  assert.deepEqual(table.hand.map(card => card.node.position), positions);
  command = 'lobbyShown';
  table.update(.1);
  assert.equal(table.board.active, false);
  assert.equal(table.dealing, false);
  assert.equal(table.dealLayer.active, false);
  begin(table);
  table.clock.finish();
  settled(table, 17);
});

test('a slow table request borrows the title and restores the latest snapshot without covering the hand', t => {
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const nativeProgress = [];
  t.mock.method(readModule('cc').native.reflection, 'callStaticMethod', (_, method, signature, text) => {
    if (method === 'tableLoading') nativeProgress.push(text);
    return method === 'animationsEnabled';
  });
  const table = start();
  begin(table);
  table.clock.finish();
  const title = table.hud.room.string;
  const hand = table.hand.map(c => ({ ...c.node.position }));
  nativeProgress.length = 0;
  table.tableLoading('确认倍数');
  now += 200;
  table.update(.1);
  assert.equal(table.hud.room.string, title);
  table.tableLoading('');
  now += 500;
  table.update(.1);
  assert.equal(table.hud.room.string, title);
  table.tableLoading('恢复牌局');
  now += 300;
  table.update(.1);
  assert.equal(table.hud.room.string, '恢复牌局…');
  const snapshot = structuredClone(table.live.table);
  snapshot.game.highBid = 3;
  table.hud.show(snapshot, true);
  assert.equal(table.hud.room.string, '恢复牌局…');
  table.tableLoading('');
  assert.match(table.hud.room.string, /底分 3$/);
  assert.deepEqual(table.hand.map(c => c.node.position), hand);
  assert.deepEqual(nativeProgress, []);
});

test('a late recorder reply cannot reopen a rematch after returning to the lobby', t => {
  const commands = [], replies = [];
  t.mock.method(readModule('cc').native.reflection, 'callStaticMethod', (owner, method) => {
    if (method === 'pollLobby') return commands.shift() || '';
    if (owner.endsWith('/RecorderBridge') && method === 'poll') return replies.shift() || '';
    return method === 'animationsEnabled';
  });
  const table = start();
  begin(table);
  table.startClassic();
  const discarded = table.pendingClassic;
  table.returnToLobby();
  replies.push(JSON.stringify({ gameId: discarded.table().game.gameId, source: 'round' }));
  commands.push('lobbyShown', 'classic');
  table.update(.1);
  assert.equal(table.board.active, false);
  table.update(.1);
  const next = table.pendingClassic;
  assert.notEqual(next, discarded);
  table.update(.1);
  assert.equal(table.board.active, false);
  replies.push(JSON.stringify({ gameId: next.table().game.gameId, source: 'none' }));
  table.update(.1);
  assert.equal(table.classic, next);
  assert.equal(table.hud.recorderFrame.active, false);
});

test('a bid update while cards are arriving keeps their current poses and the remaining deal', () => {
  const table = start();
  begin(table);
  table.clock.tick(.35);
  const before = table.hand.map(card => ({ ...card.node.position }));
  const snapshot = structuredClone(table.live.table);
  snapshot.game.version++;
  const event = { action: 'bid', bid: 0, seat: snapshot.mySeat, version: snapshot.game.version, deal: snapshot.game.deal, at: 0 };
  snapshot.game.events = [event];
  table.live.table = snapshot;
  table.renderGame(snapshot, false, event);
  assert.equal(table.dealing, true);
  assert.deepEqual(table.hand.map(card => card.node.position), before);
  table.clock.finish();
  settled(table, 17);
});

test('landlord pickup moves only the new cards and survives another seat choosing a factor', () => {
  const table = start();
  begin(table);
  table.clock.finish();
  const snapshot = structuredClone(table.live.table);
  Object.assign(snapshot.game, { phase: 'double', landlord: 0, doubles: [null, null, null] });
  snapshot.game.kitty = readModule('client/assets/cards.ts').deck.filter(card => !snapshot.game.hand.includes(card)).slice(0, 3);
  snapshot.game.hand = [...snapshot.game.hand, ...snapshot.game.kitty];
  const original = table.hand.map(card => ({ ...card.node.position }));
  table.live.table = snapshot;
  table.renderGame(snapshot, true, null, 'pickup');
  original.forEach((position, i) => assert.deepEqual(table.hand[i].node.position, position));
  table.clock.tick(.15);
  const before = table.hand.map(card => ({ ...card.node.position }));
  const event = { action: 'double', seat: 1, factor: 2 };
  table.renderGame(snapshot, false, event);
  assert.equal(table.dealing, true);
  assert.deepEqual(table.hand.map(card => card.node.position), before);
  table.clock.finish();
  settled(table, 20);

  const restored = start();
  restored.live.table = snapshot;
  restored.renderGame(snapshot, true, null, 'restore');
  settled(restored, 20);
});

test('either opponent receives three hidden kitty cards while our hand stays still', () => {
  for (const landlord of [1, 2]) {
    const table = start();
    begin(table);
    table.clock.finish();
    const before = table.hand.map(card => ({ ...card.node.position }));
    const snapshot = structuredClone(table.live.table);
    Object.assign(snapshot.game, { phase: 'double', landlord, kitty: ['3S', '4H', '5D'] });
    snapshot.game.counts[landlord] = 20;
    table.live.table = snapshot;
    table.renderGame(snapshot, true, null, 'pickup');
    table.clock.tick(.15);
    assert.deepEqual(table.hand.map(card => card.node.position), before);
    assert.equal(table.dealBacks.filter(node => node.activeInHierarchy).length, 3);
    table.clock.finish();
    settled(table, 17);
    assert.equal((landlord === 1 ? table.rightRemaining : table.leftRemaining).string, '20');
  }
});
