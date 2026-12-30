import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { localRules } from '../ci/local-game.mjs';
import { LiveSession, decisionVoice, liveError } from '../client/assets/Live.ts';
import { kitty, recorder as recorderLayout } from '../client/assets/CardLayout.ts';

// Exercise the actual HUD callbacks and shared offline rules. The renderer
// stub supplies only Cocos node/colour primitives, without a native runtime.
const assets = new URL('../client/assets/', import.meta.url);
const sources = localRules();
const hook = registerHooks({
  resolve(specifier, context, resolve) {
    if (specifier === 'cc') return { shortCircuit: true, url: 'mock:cc' };
    if (context.parentURL?.startsWith(assets.href) && specifier.startsWith('./')) {
      return { shortCircuit: true, url: new URL(specifier + '.ts', assets).href };
    }
    return resolve(specifier, context);
  },
  load(url, context, load) {
    if (url === 'mock:cc') return { shortCircuit: true, format: 'module', source: `
      export class Color { fromHEX(hex) { this.hex = hex; return this; } }
      export class UIOpacity { opacity = 255; }
      export class Label {}
      export class Node {}
    ` };
    if (!url.startsWith(assets.href)) return load(url, context);
    const source = sources[url.slice(assets.href.length, -3)] ?? readFileSync(new URL(url), 'utf8');
    return { shortCircuit: true, format: 'module', source: stripTypeScriptTypes(source) };
  },
});
const { LiveHud } = await import('../client/assets/LiveHud.ts');
const { TableSettlement } = await import('../client/assets/TableSettlement.ts');
const { Classic } = await import('../client/assets/Classic.ts');
hook.deregister();

function table(game = {}) {
  return { code: '012345', mySeat: 0, seats: [0, 1, 2].map(() => ({ computer: false, username: '好友' })),
    game: { gameId: 'props-one', rulesVersion: 3, version: 7, phase: 'play', turn: 1, deal: 1,
      landlord: 0, highBid: 1, bids: [1, 0, 0], doubles: [1, 1, 1], kitty: ['AS', 'KS', 'QS'],
      hand: ['2H', '4D'], hint: [], counts: [2, 5, 3], target: null,
      deadline: 20000, serverTime: 1000, multiplier: 1, winner: null, spring: null, scores: [0, 0, 0],
      events: [], props: { recorder: 1, superDouble: 1, recorderActive: false }, ...game } };
}

class DrawNode {
  active = true;
  components = [];
  constructor(parent) { this.parent = parent; }
  addComponent(Type) { const component = new Type(); this.components.push(component); return component; }
  setPosition() {}
  setSiblingIndex() {}
}

function screen(Renderer = LiveHud, withArt = false) {
  const root = new DrawNode(), labels = [], buttons = [], boxes = [], calls = [], images = [];
  function text(string, x, y, size, color, parent = root) {
    const label = { string, x, y, size, color, node: new DrawNode(parent) };
    labels.push(label); return label;
  }
  const draw = { text,
    image: withArt ? (key, x, y, width, height) => {
      const node = new DrawNode(root); images.push({ key, x, y, width, height, node }); return node;
    } : undefined,
    box(x, y, width, height) { const node = new DrawNode(root); boxes.push({ x, y, width, height, node }); return node; },
    button(x, y, width, title, fill, edge, color, run) {
      const label = text(title, x, y, 27, color, new DrawNode(root));
      buttons.push({ title, label, run, x, y, width }); return label;
    },
  };
  const hud = new Renderer(root, draw, (...args) => calls.push(args));
  return { hud, root, labels, boxes, buttons, calls, images };
}

test('table artwork preserves recorder consumption and follows the current identity and wallet', () => {
  const { hud, images, labels, buttons, calls } = screen(LiveHud, true);
  const landlord = images.find(i => i.key === 'landlordHat').node;
  const farmer = images.find(i => i.key === 'farmerHat').node;
  hud.show(table({ phase: 'bid', landlord: null }), true);
  assert.equal(landlord.active, false);
  assert.equal(farmer.active, false);
  hud.show({ ...table(), economy: { name: '休闲场', baseCoins: 10, effectiveMultiplier: 8, multiplierCap: 64 },
    wallet: { balance: 12000, available: 10720 } }, false);
  assert.equal(landlord.active, true);
  assert.equal(farmer.active, false);
  assert.ok(labels.some(l => l.string === '12,000'));
  assert.ok(labels.some(l => l.string === '8'));
  buttons.find(b => b.title === '记牌器').run();
  assert.deepEqual(calls, [['use-prop']]);
  hud.show(table({ landlord: 1, phase: 'settled' }), false);
  assert.equal(landlord.active, false);
  assert.equal(farmer.active, true);
  assert.equal(images.find(i => i.key === 'recorder').node.active, false);
  assert.equal(images.find(i => i.key === 'clock').node.active, false);
});

test('settlement artwork switches victory, defeat and capped role badges without stale images', () => {
  const { hud, images } = screen(TableSettlement, true);
  const image = key => images.find(i => i.key === key).node;
  const won = table({ phase: 'settled', scores: [128, -64, -64], multiplier: 64, winner: 0 });
  hud.show({ ...won, economy: { name: '休闲场', baseCoins: 10, effectiveMultiplier: 64, multiplierCap: 64,
    settlement: { delta: 1280, balanceAfter: 13280 } } }, false);
  assert.equal(image('winTitle').active, true);
  assert.equal(image('loseTitle').active, false);
  assert.equal(image('landlordHat').active, true);
  assert.equal(image('farmerHat').active, false);
  assert.ok(images.filter(i => i.key === 'capped').every(i => i.node.active));
  hud.show(table({ phase: 'settled', scores: [-8, 4, 4], landlord: 1 }), true);
  assert.equal(image('winTitle').active, false);
  assert.equal(image('winGlow').active, false);
  assert.equal(image('loseTitle').active, true);
  assert.equal(image('landlordHat').active, false);
  assert.equal(image('farmerHat').active, true);
  assert.ok(images.filter(i => i.key === 'capped').every(i => !i.node.active));
});

test('recorder commands are allowed off turn, locked while sending and blocked when unavailable or settled', () => {
  const live = new LiveSession();
  live.accept(table(), 100);
  assert.deepEqual(JSON.parse(live.command('use-prop', { prop: 'recorder' })),
    { gameId: 'props-one', version: 7, prop: 'recorder' });
  assert.equal(live.command('use-prop', { prop: 'recorder' }), null);
  assert.equal(live.command('play', { cards: ['4D'] }), null);
  for (const change of [
    { phase: 'settled' }, { props: undefined },
    { props: { recorder: 0, superDouble: 1, recorderActive: false } },
    { props: { recorder: 1, superDouble: 1, recorderActive: true } },
  ]) {
    const session = new LiveSession(); session.accept(table(change), 100);
    assert.equal(session.command('use-prop', { prop: 'recorder' }), null);
    assert.equal(session.sending, false);
  }
});

test('ambiguous prop failures resync without retrying consumption and recover the activated recorder', () => {
  const live = new LiveSession(); live.accept(table(), 100);
  live.command('use-prop', { prop: 'recorder' });
  live.finishRequest({ action: 'use-prop', error: 'NETWORK_ERROR' }, 200);
  assert.equal(live.offline, true);
  assert.equal(live.command('use-prop', { prop: 'recorder' }), null);
  const props = { recorder: 0, superDouble: 1, recorderActive: true };
  assert.equal(live.accept(table({ version: 8, props, recorder: Array(15).fill(1) }), 1600).recovered, true);
  assert.deepEqual(live.table.game.props, props);
  assert.equal(live.command('use-prop', { prop: 'recorder' }), null);
  assert.equal(decisionVoice({ action: 'use-prop', prop: 'recorder' }), null);
  for (const code of ['PROP_EMPTY', 'PROP_ALREADY_USED', 'PROP_UNAVAILABLE', 'INVALID_PROP']) {
    assert.notEqual(liveError(code), liveError('unknown'));
  }
});

test('HUD enables the recorder once, updates all 15 ranks and toggles visibility without using another card', () => {
  const { hud, buttons, labels, boxes, calls } = screen();
  const recorder = buttons.find(b => b.title === '记牌器');
  hud.show(table(), false);
  assert.equal(recorder.label.string, '记牌器 ×1');
  recorder.run();
  assert.deepEqual(calls, [['use-prop']]);
  calls.length = 0;
  const active = table({ props: { recorder: 0, superDouble: 1, recorderActive: true },
    recorder: [0, 1, 2, 3, 4, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2] });
  hud.show(active, false);
  assert.equal(recorder.label.string, '记牌器 ‹');
  const counts = labels.filter(label => label.y === recorderLayout.countY);
  assert.deepEqual(counts.map(label => label.string), active.game.recorder.map(String));
  assert.equal(counts[0].color.hex, '#8EA6C3');
  assert.ok(counts.every(label => label.node.active));
  const frame = boxes.find(box => box.width === recorderLayout.width);
  const ranks = labels.filter(label => label.y === recorderLayout.rankY);
  assert.equal(ranks.length, 15);
  assert.equal(ranks[0].string, '大');
  assert.equal(ranks[1].string, '小');
  assert.notEqual(ranks[0].color, ranks[1].color, 'kings retain both text and color cues');
  assert.ok(labels.some(label => label.string === '本局底牌' && label.x === kitty.x));
  assert.equal(frame.node.active, true);
  recorder.run();
  assert.equal(recorder.label.string, '记牌器 ›');
  assert.equal(frame.node.active, false);
  assert.ok(counts.every(label => !label.node.active));
  hud.show(active, false);
  assert.equal(frame.node.active, false);
  recorder.run();
  assert.equal(frame.node.active, true);
  assert.deepEqual(calls, []);
  hud.show(table({ ...active.game, phase: 'settled' }), false);
  assert.equal(frame.node.active, false);
  assert.equal(recorder.label.node.parent.active, false);
  hud.show(table({ ...active.game, gameId: 'props-two' }), false);
  assert.equal(frame.node.active, true);
});

test('HUD disables exhausted cards and shows the super-double cost only while choosing a factor', () => {
  const { hud, buttons, labels, calls } = screen();
  const recorder = buttons.find(b => b.title === '记牌器');
  const superDouble = buttons.find(b => b.title === '超级加倍');
  const game = { phase: 'double', turn: -1, doubles: [null, null, null] };
  hud.show(table(game), true);
  assert.equal(superDouble.label.string, '超级加倍 ×4');
  assert.equal(superDouble.label.node.parent.components[0].opacity, 255);
  superDouble.run();
  assert.deepEqual(calls, [['double', 4]]);
  calls.length = 0;
  hud.show(table({ ...game, props: { recorder: 0, superDouble: 0, recorderActive: false } }), true);
  assert.equal(superDouble.label.node.parent.components[0].opacity, 105);
  assert.equal(recorder.label.node.parent.components[0].opacity, 105);
  superDouble.run(); recorder.run();
  assert.deepEqual(calls, []);
  const cost = labels.find(label => label.y === 366);
  assert.equal(cost.node.active, true);
  assert.equal(cost.string, '超级加倍卡已用完');
  hud.show(table({ ...game, doubles: [4, null, null] }), true);
  assert.equal(cost.node.active, false);
  hud.show(table({ props: undefined }), true);
  assert.equal(recorder.label.node.parent.active, false);
});

test('settlement opens once, preserves inspecting the table on wallet refresh, and can be reopened', () => {
  const { hud: result, root, buttons } = screen(TableSettlement);
  const settled = table({ phase: 'settled', scores: [8, -4, -4], multiplier: 4, winner: 0 });
  result.show(settled, true);
  assert.equal(root.active, true);
  buttons.find(b => b.title === '查看牌桌').run();
  assert.equal(root.active, false);
  result.show({ ...settled, wallet: { balance: 14000 } }, true);
  assert.equal(root.active, false);
  result.show(settled, true, true);
  assert.equal(root.active, true);
  result.show(table({ gameId: 'next-hand' }), true);
  assert.equal(root.active, false);
  result.show({ ...settled, game: { ...settled.game, gameId: 'next-hand' } }, true);
  assert.equal(root.active, true);
});

test('settlement separates free points from capped coins and retains lobby and next actions', () => {
  const { hud: result, labels, buttons, calls } = screen(TableSettlement);
  const settled = table({ phase: 'settled', scores: [-512, 256, 256], multiplier: 256, winner: 1 });
  result.show(settled, true);
  assert.ok(labels.some(l => l.string === '−512 分'));
  assert.ok(labels.some(l => l.string === '免费对局 · 不扣金豆'));
  result.show({ ...settled, economy: { name: '休闲场', baseCoins: 10, effectiveMultiplier: 64, multiplierCap: 64,
    settlement: { delta: -1280, balanceAfter: 8720 } } }, false);
  assert.ok(labels.some(l => l.string === '−1,280 金豆'));
  assert.ok(labels.some(l => l.string === '结算后 8,720'));
  assert.ok(labels.some(l => l.string.includes('按 64 倍封顶')));
  assert.equal(labels.find(l => l.x === 984 && l.y === 344).string, '−1,280');
  buttons.find(b => b.title === '返回大厅').run();
  buttons.find(b => b.title === '再来一局').run();
  assert.deepEqual(calls, [['temp'], ['next']]);
});

test('super double rejects exhausted cards locally and still permits normal doubling', () => {
  const live = new LiveSession();
  live.accept(table({ phase: 'double', turn: -1, doubles: [null, null, null],
    props: { recorder: 1, superDouble: 0, recorderActive: false } }), 100);
  assert.equal(live.command('double', { factor: 4 }), null);
  assert.ok(live.command('double', { factor: 2 }));
});

test('offline games support recorder use without taking a turn and start the next game with fresh trials', () => {
  const game = new Classic(), before = game.table();
  const active = game.move('use-prop', { prop: 'recorder' });
  assert.equal(typeof active, 'object');
  assert.equal(active.game.version, before.game.version + 1);
  assert.equal(active.game.turn, before.game.turn);
  assert.equal(active.game.deadline, before.game.deadline);
  assert.equal(active.game.recorder.reduce((a, b) => a + b), 37);
  assert.equal(game.move('use-prop', { prop: 'recorder' }), 'PROP_ALREADY_USED');
  assert.equal(new Classic().table().game.props.recorder, 1);
});
