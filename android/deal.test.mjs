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

test('reduced motion, early departure and the next deal leave no hidden cards or old tracks', () => {
  const table = start();
  table.clock.reduced = true;
  begin(table);
  settled(table, 17);
  table.clock.reduced = false;
  table.startPractice('practice');
  table.clock.tick(.25);
  table.returnToLobby();
  assert.equal(table.dealing, false);
  assert.equal(table.dealLayer.active, false);
  begin(table);
  table.clock.finish();
  settled(table, 17);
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
