import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import test from 'node:test';
import { localRules } from '../ci/local-game.mjs';
import { LiveSession, decisionVoice, liveError, revealedHands } from '../client/assets/Live.ts';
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

test('table artwork cannot manually activate the recorder and follows the current identity and wallet', () => {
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
  assert.deepEqual(calls, []);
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

test('HUD displays automatic activation, updates all 15 ranks and only toggles visibility', () => {
  const { hud, buttons, labels, boxes, calls } = screen();
  const recorder = buttons.find(b => b.title === '记牌器');
  hud.show(table(), false);
  assert.equal(recorder.label.string, '记牌器 未启用');
  recorder.run();
  assert.deepEqual(calls, []);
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
  assert.ok(labels.some(label => label.string === '底牌' && label.x === kitty.x && !label.node.active));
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
  assert.equal(cost.string, '卡已用完');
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

test('offline games start disabled and apply native account authorization without taking a turn', () => {
  const game = new Classic(), before = game.table();
  assert.equal(before.game.props.recorderActive, false);
  assert.equal(game.move('use-prop', { prop: 'recorder' }), 'PROP_EMPTY');
  game.enableRecorder('round');
  const active = game.table();
  assert.equal(typeof active, 'object');
  assert.equal(active.game.version, before.game.version);
  assert.equal(active.game.turn, before.game.turn);
  assert.equal(active.game.deadline, before.game.deadline);
  assert.equal(active.game.recorder.reduce((a, b) => a + b), 37);
  assert.equal(game.move('use-prop', { prop: 'recorder' }), 'PROP_ALREADY_USED');
  assert.equal(active.game.props.recorderSource, 'round');
  assert.equal(new Classic().table().game.props.recorder, 0);
  assert.equal(new Classic().table().game.props.recorderActive, false);
});

test('reveal button sends an independent off-turn command with the offered factor and closes after confirmation', () => {
  const { hud, buttons, calls, labels } = screen();
  const reveal = buttons.find(b => b.title === '明牌 ×2');
  hud.show(table({ phase: 'bid', canReveal: false }), true);
  assert.equal(reveal.label.node.parent.active, false);
  reveal.run();
  assert.deepEqual(calls, []);
  const visible = table({ phase: 'bid', turn: 1, highBid: 0, landlord: null, bids: [null, null, null], canReveal: true, revealFactor: 3,
    revealed: [false, false, false] });
  hud.show(visible, true);
  assert.equal(reveal.label.node.parent.active, true);
  assert.equal(reveal.label.string, '明牌 ×3');
  assert.equal(labels.some(l => l.string.includes('公开自己的手牌')), false);
  reveal.run();
  assert.deepEqual(calls, [['reveal']]);
  const live = new LiveSession();
  live.accept(visible, 100);
  assert.deepEqual(JSON.parse(live.command('reveal')), { gameId: 'props-one', version: 7 });
  assert.equal(live.command('reveal'), null);
  const active = table({ ...visible.game, version: 8, canReveal: false, revealed: [true, false, false] });
  live.finishRequest({ action: 'reveal', table: active }, 101);
  live.accept(active, 101);
  hud.show(active, true);
  assert.equal(reveal.label.node.parent.active, false);
  assert.ok(labels.some(l => l.string === '身份待定 · 明牌'));
  reveal.run();
  assert.deepEqual(calls, [['reveal']]);
  assert.equal(live.command('reveal'), null);
  assert.match(liveError('REVEAL_CLOSED'), /锁定/);
  hud.show(table({ phase: 'double', doubles: [null, null, null], canReveal: true, revealFactor: 2 }), true);
  assert.equal(reveal.label.string, '明牌 ×2');
  hud.show(table({ phase: 'double', canReveal: false, revealFactor: 0 }), true);
  assert.equal(reveal.label.node.parent.active, false);
  hud.show(table({ ...active.game, phase: 'settled' }), true);
  assert.equal(reveal.label.node.parent.active, false);
});

test('revealed opponent hands retain their left/right seats, copy snapshots and yield to settlement', () => {
  const hands = [['3S'], ['4H'], ['5C']];
  const snapshot = table({ revealed: [false, true, true], revealedHands: hands });
  assert.deepEqual(revealedHands(snapshot), [
    { seat: 2, side: 0, cards: ['5C'] }, { seat: 1, side: 1, cards: ['4H'] },
  ]);
  const right = { ...snapshot, game: { ...snapshot.game, revealed: [false, true, false] } };
  assert.deepEqual(revealedHands(right), [{ seat: 1, side: 1, cards: ['4H'] }]);
  const rotated = { ...snapshot, mySeat: 1, game: { ...snapshot.game, revealed: [true, true, false] } };
  assert.deepEqual(revealedHands(rotated), [{ seat: 0, side: 0, cards: ['3S'] }]);
  revealedHands(snapshot)[0].cards.pop();
  assert.deepEqual(hands[2], ['5C']);
  assert.deepEqual(revealedHands(table({ revealed: [true, true, true] })), []);
  assert.deepEqual(revealedHands(table({ ...snapshot.game, phase: 'settled' })), []);
});

test('offline reveal uses shared validation and leaves the double choice and countdown intact', () => {
  const early = new Classic(), before = early.table();
  const earlyReveal = early.move('reveal', {});
  assert.equal(earlyReveal.game.multiplier, 3);
  assert.equal(earlyReveal.game.events.at(-1).factor, 3);
  assert.equal(earlyReveal.game.deadline, before.game.deadline);
  const match = new Classic();
  assert.equal(match.table().game.revealFactor, 3);
  let current = match.table();
  while (current.game.phase === 'bid') {
    current = current.game.turn === 0 ? match.move('bid', { bid: current.game.highBid ? 0 : 1 }) :
      match.tick((current.game.deadline - match.now) / 1000);
  }
  assert.equal(current.game.phase, 'double');
  const active = match.move('reveal', {});
  assert.equal(active.game.multiplier, current.game.multiplier * 2);
  assert.deepEqual(active.game.revealed, [true, false, false]);
  assert.deepEqual(active.game.revealedHands, [active.game.hand, null, null]);
  assert.deepEqual(active.game.doubles, current.game.doubles);
  assert.equal(active.game.deadline, current.game.deadline);
  assert.equal(match.move('reveal', {}), 'ALREADY_REVEALED');
  const confirmed = match.move('double', { factor: 2 });
  assert.equal(typeof confirmed, 'object');
  assert.equal(confirmed.game.canReveal, false);
  assert.deepEqual(new Classic().table().game.revealed, [false, false, false]);
});

test('paid games show uncapped table multiples, no surrender and per-seat settlement flags', () => {
  const active={ ...table({multiplier:384}),quick:true,economy:{economyVersion:2,baseCoins:10,name:'休闲场',
    effectiveMultiplier:384,openingBalances:[5000,2000,8000],lockedAmount:5000} };
  const {hud,buttons,labels,calls}=screen(LiveHud,true);
  hud.show(active,false);
  const leave=buttons.find(b=>b.title==='离开房间');
  assert.equal(leave.label.node.parent.active,false);
  leave.run();
  assert.deepEqual(calls,[]);
  assert.ok(labels.some(l=>l.string==='384'));
  assert.ok(labels.some(l=>l.string==='开局金豆  5,000'));
  buttons.find(b=>b.title==='暂离').run();
  assert.deepEqual(calls,[['temp']]);
  const result=screen(TableSettlement,true);
  active.game.phase='settled';active.game.winner=2;active.game.scores=[-768,384,384];
  active.economy.settlement={delta:-5000,deltas:[-5000,2000,3000],balanceAfter:0};
  result.hud.show(active,false);
  assert.deepEqual(result.images.filter(i=>i.key==='capped').map(i=>i.node.active),[false,false,true]);
  assert.equal(result.labels.filter(l=>l.string==='384').length,3);
  assert.ok(result.labels.some(l=>l.y===344&&l.string==='破产'));
  assert.ok(result.labels.some(l=>l.y===416&&l.string==='+3,000'));
  assert.ok(result.labels.some(l=>l.y===488&&l.string==='+2,000'));
  active.economy.entryMinimum=2000;
  result.hud.show(active,false);
  const next=result.buttons.find(b=>b.title==='再来一局').label;
  assert.equal(next.string,'余额不足，回大厅');
  result.hud.show({...active,wallet:{balance:3000}},false);
  assert.equal(next.string,'再来一局');
  assert.ok(result.labels.some(l=>l.string==='结算后 0'));
  result.hud.show({...active,economy:undefined},false);
  assert.ok(result.labels.every(l=>l.string!=='破产'));
  hud.show(table(),false);
  assert.equal(leave.label.node.parent.active,true);
});
