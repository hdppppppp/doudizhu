import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveSession, bidName, decisionVoice, liveError, liveTip, myTurn, playedKitty, player, settlementHands, tableMusic } from '../client/assets/Live.ts';
import { RoundSounds } from '../client/assets/Effects.ts';

const target = { seat: 0, cards: ['3D'], type: 'single' };
const played = {
  ...target, action: 'play', remaining: 4, auto: false,
  deal: 1, version: 8, at: 9900,
};

function table(overrides = {}) {
  return {
    code: '012345', mySeat: 1,
    seats: [
      { computer: false, username: '小林' },
      { computer: false, username: '阿南' },
      { computer: true, username: null },
    ],
    game: {
      gameId: 'round-one', version: 7, turn: 1, phase: 'play', deal: 1,
      highBid: 2, bids: [2, 0, 0], landlord: 0, kitty: ['5C', '6C', '7C'],
      hand: ['AS', '8C'], hint: ['8C'], counts: [5, 2, 3], target: null,
      serverTime: 10000, deadline: 30000, multiplier: 1,
      spring: null, winner: null, scores: [0, 0, 0], events: [],
      ...overrides,
    },
  };
}

function session(overrides) {
  const live = new LiveSession();
  live.accept(table(overrides), 100);
  return live;
}

test('round sounds play the deal, kitty flip and landlord confirmation once, without replaying recovery', () => {
  const audio = new RoundSounds();
  const bid = table({ phase: 'bid', version: 1, landlord: null, counts: [17, 17, 17] });
  assert.deepEqual(audio.accept(bid, true), [{ at: 0, name: 'deal' }]);
  assert.deepEqual(audio.accept(bid), []);
  const double = table({ phase: 'double', version: 5 });
  assert.deepEqual(audio.accept(double), [{ at: 0, name: 'flip' }, { at: .42, name: 'landlord' }]);
  assert.deepEqual(audio.accept(double), []);
  assert.deepEqual(audio.accept(table({ phase: 'double', version: 6 })), []);
  assert.deepEqual(audio.accept(bid), []);
  assert.deepEqual(audio.accept(table({ phase: 'play', version: 9 }), true), []);
  const redeal = table({ phase: 'bid', version: 10, deal: 2, landlord: null });
  assert.deepEqual(audio.accept(redeal), [{ at: 0, name: 'deal' }]);
  assert.deepEqual(audio.accept(bid), []);
  const late = new RoundSounds();
  assert.deepEqual(late.accept(table({ phase: 'play' }), true), []);
  const resumed = new RoundSounds();
  resumed.accept(bid);
  assert.deepEqual(resumed.accept(double, true), []);
});

test('only a fresh positive settlement counts up, with one score tick under reduced motion', () => {
  for (const reduced of [false, true]) {
    const audio = new RoundSounds();
    audio.accept(table());
    const win = table({ phase: 'settled', version: 8, winner: 2, scores: [-8, 4, 4] });
    assert.deepEqual(audio.accept(win, false, reduced),
      (reduced ? [0] : [.12, .30, .48]).map(at => ({ at, name: 'score' })));
    assert.deepEqual(audio.accept(win, true), []);
    assert.deepEqual(audio.accept(table({ ...win.game, version: 9 })), []);
    assert.ok(liveTip(win, 0).includes('+0 分'));
    assert.ok(liveTip(win).includes('+4 分'));
    const losing = new RoundSounds();
    losing.accept(table());
    assert.deepEqual(losing.accept(table({ phase: 'settled', version: 8, scores: [8, -4, -4] })), []);
    const resumed = new RoundSounds();
    resumed.accept(table());
    assert.deepEqual(resumed.accept(win, true), []);
  }
});

test('the five-second alert fires once for our own turn, including doubling, with no replay after resume', () => {
  const audio = new RoundSounds(), t = table();
  for (const seconds of [10, 8, 6]) assert.equal(audio.countdown(t, seconds), false);
  assert.equal(audio.countdown(t, 5), true);
  for (const seconds of [5, 4, 3]) assert.equal(audio.countdown(t, seconds), false);
  audio.pause();
  assert.equal(audio.countdown(t, 2), false);
  const next = table({ deadline: 60000 });
  assert.equal(audio.countdown(next, 10), false);
  assert.equal(audio.countdown(next, 4), true);
  assert.equal(audio.countdown(table({ turn: 2 }), 5), false);
  assert.equal(new RoundSounds().countdown(t, 4), false);
  const double = table({ phase: 'double', doubles: [1, null, null], turn: -1 });
  assert.equal(audio.countdown(double, 9), false);
  assert.equal(audio.countdown(double, 5), true);
  assert.equal(audio.countdown(table({ ...double.game, doubles: [1, 1, null] }), 4), false);
  assert.equal(audio.countdown(table({ phase: 'settled' }), 4), false);
});

test('settlement music follows each seat score including the winning farmer partner', () => {
  const farmersWin = table({ phase: 'settled', winner: 2, landlord: 0, scores: [-8, 4, 4], counts: [2, 3, 0] });
  assert.equal(tableMusic(farmersWin), 'win');
  assert.equal(tableMusic({ ...farmersWin, mySeat: 0 }), 'lose');
  assert.equal(tableMusic({ ...farmersWin, mySeat: 2 }), 'win');
  const landlordWins = table({ phase: 'settled', winner: 0, scores: [8, -4, -4], counts: [0, 1, 2] });
  assert.equal(tableMusic(landlordWins), 'lose');
  assert.equal(tableMusic({ ...landlordWins, mySeat: 0 }), 'win');
  assert.equal(tableMusic(table({ phase: 'settled', scores: [0, 0, 0] })), 'lose');
});

test('only active play uses urgent music and a fresh deal restores the normal track', () => {
  assert.equal(tableMusic(table()), 'urgent');
  assert.equal(tableMusic(table({ counts: [3, 1, 9] })), 'urgent');
  assert.equal(tableMusic(table({ counts: [0, 5, 9] })), 'table');
  assert.equal(tableMusic(table({ counts: [3, 5, 9] })), 'table');
  assert.equal(tableMusic(table({ phase: 'bid' })), 'table');
  assert.equal(tableMusic(table({ phase: 'double' })), 'table');
});

test('settlement hands map to the left and right opponents for every seat and either result', () => {
  const remainingHands = [['AS', '2H'], [], ['RB']];
  for (const scores of [[2, -1, -1], [-2, 1, 1]]) {
    for (let mySeat = 0; mySeat < 3; mySeat++) {
      const t = { ...table({ phase: 'settled', scores, remainingHands }), mySeat };
      const hands = settlementHands(t);
      assert.deepEqual(hands.map(hand => hand.seat), [(mySeat + 2) % 3, (mySeat + 1) % 3]);
      for (const hand of hands) assert.deepEqual(hand.cards, remainingHands[hand.seat]);
      hands[0].cards.push('3D');
      assert.equal(remainingHands.flat().includes('3D'), false);
      assert.deepEqual(settlementHands({ ...t, game: { ...t.game, phase: 'play' } }), []);
    }
  }
  assert.deepEqual(settlementHands(table({ phase: 'settled' })), []);
});

test('WS snapshots keep command acknowledgements separate and replace frequent polling with a watchdog', () => {
  const live = new LiveSession(true);
  live.accept(table(), 100);
  assert.equal(live.shouldRefresh(1000), false);
  assert.equal(live.shouldRefresh(30099), false);
  assert.equal(live.shouldRefresh(30100), true);
  assert.ok(live.command('play', { cards: ['8C'] }));
  live.finishRequest({ action: 'snapshot', table: table({ version: 8 }) }, 200);
  assert.equal(live.sending, true);
  assert.equal(live.command('play', { cards: ['8C'] }), null);
  live.finishRequest({ action: 'play', table: table({ version: 8 }) }, 210);
  assert.equal(live.sending, false);
});

test('WS reconnection restores a snapshot without replaying its most recent voice', () => {
  const live = new LiveSession(true);
  live.accept(table(), 100);
  const next = table({ version: 8, target, events: [played] });
  live.finishRequest({ action: 'snapshot', table: next, resync: true }, 200);
  const change = live.accept(next, 200);
  assert.equal(change.recovered, true);
  assert.equal(change.event, null);
  assert.equal(live.offline, false);
});

test('classic online rematch accepts a fresh deal in the same room with no old actions or multiplier', () => {
  const live = new LiveSession();
  const done = { ...table({ rulesVersion: 3, phase: 'settled', version: 72, multiplier: 64,
    turn: -1, deadline: 0, events: [played] }), quick: true };
  live.accept(done, 100);
  assert.equal(live.shouldRefresh(5000), false);
  assert.deepEqual(JSON.parse(live.command('next')), { gameId: 'round-one', version: 72 });
  assert.equal(live.command('next'), null);
  const fresh = { ...table({ rulesVersion: 3, gameId: 'round-two', version: 1,
    highBid: 0, phase: 'bid', bids: [null, null, null], landlord: null, kitty: [] }), quick: true };
  assert.equal(live.finishRequest({ action: 'next', table: fresh }, 120), 'apply');
  const change = live.accept(fresh, 120);
  assert.equal(change.deal, true);
  assert.equal(change.event, null);
  assert.equal(live.table.quick, true);
  assert.equal(live.table.game.multiplier, 1);
  assert.equal(live.command('next'), null);
  assert.equal(liveTip(live.table), '轮到你叫地主');
  assert.equal(live.shouldRefresh(1200), true);
});

test('only the exact kitty cards played by the landlord fade, including grouped plays', () => {
  const g = table({ kitty: ['5H', '6C', '7D'] }).game;
  g.events.push({ ...played, cards: ['5S'] }, { ...played, deal: 0, cards: ['6C'] },
    { ...played, seat: 2, cards: ['7D'] });
  assert.deepEqual(playedKitty(g), []);
  g.events.push({ ...played, cards: ['5H'] });
  assert.deepEqual(playedKitty(g), ['5H']);
  g.events.push({ ...played, auto: true, type: 'straight', cards: ['10H', '9D', '8S', '7D', '6C'] });
  assert.deepEqual(playedKitty(g), ['5H', '6C', '7D']);
  assert.deepEqual(playedKitty({ ...g, phase: 'bid' }), []);
  assert.deepEqual(playedKitty({ ...g, deal: 2 }), []);
  assert.deepEqual(playedKitty({ ...g, landlord: null }), []);
});

test('catch-up restores the faded kitty after the trick clears and resets on a new game', () => {
  const live = session();
  live.offline = true;
  const snapshot = table({ version: 10, kitty: ['小B', '大R', '10D'], events: [
    { ...played, type: 'rocket', cards: ['大R', '小B'] },
    { ...played, seat: 1, version: 9, action: 'pass', cards: undefined },
    { ...played, seat: 2, version: 10, action: 'pass', cards: undefined },
  ] });
  assert.equal(live.accept(snapshot, 500).event, null);
  assert.deepEqual(playedKitty(live.table.game), ['小B', '大R']);
  assert.deepEqual(playedKitty({ ...snapshot.game, phase: 'settled' }), ['小B', '大R']);
  live.accept(table({ gameId: 'round-two', kitty: snapshot.game.kitty }), 600);
  assert.deepEqual(playedKitty(live.table.game), []);
});

test('live clock uses server time and refreshes on unchanged versions without replaying', () => {
  const live = new LiveSession();
  assert.equal(live.shouldRefresh(100), false);
  const initial = table({ version: 8, events: [played], target });
  const first = live.accept(initial, 100);
  assert.equal(first.deal, true);
  assert.equal(first.event, null);
  assert.equal(live.seconds(100), 20);
  assert.equal(live.seconds(1099), 20);
  assert.equal(live.seconds(1100), 19);
  assert.equal(live.shouldRefresh(999), false);
  assert.equal(live.shouldRefresh(1000), true);
  live.refreshing = true;
  assert.equal(live.shouldRefresh(1000), false);
  live.refreshing = false;
  const again = table({ ...initial.game, serverTime: 28500 });
  assert.equal(live.accept(again, 1000), null);
  assert.equal(live.seconds(1000), 2);
  assert.equal(live.seconds(2499), 1);
  assert.equal(live.seconds(2500), 0);
  assert.equal(live.seconds(8000), 0);
});

test('only the next fresh move plays once, and stale snapshots cannot rewind the hand or timer', () => {
  const live = session({ turn: 0 });
  assert.equal(live.shouldRefresh(449), false);
  assert.equal(live.shouldRefresh(450), true);
  const current = table({ version: 8, target, events: [played], counts: [4, 2, 3] });
  const move = live.accept(current, 500);
  assert.equal(move.deal, false);
  assert.equal(move.previous.turn, 0);
  assert.deepEqual(move.event, played);
  assert.equal(live.accept(structuredClone(current), 501), null);
  assert.equal(live.accept(table({ deadline: 10000, hand: ['2D'] }), 502), null);
  assert.equal(live.seconds(502), 20);
  assert.deepEqual(live.table, current);
  assert.equal(live.shouldRefresh(1401), true);
});

test('catch-up, redeals and entering a new game suppress earlier events', () => {
  for (const [label, change, deal] of [
    ['version gap', { version: 9, events: [{ ...played, version: 9 }] }, false],
    ['old event version', { events: [{ ...played, version: 7 }] }, false],
    ['old deal number', { events: [{ ...played, deal: 0 }] }, false],
    ['expired audio', { serverTime: played.at + 1800 }, false],
    ['takeover without a play', { events: [] }, false],
    ['redeal', { deal: 2, phase: 'bid' }, true],
    ['different game', { gameId: 'round-two' }, true],
  ]) {
    const live = session();
    const next = table({ version: 8, events: [played], ...change });
    const update = live.accept(next, 150);
    assert.equal(update.event, null, label);
    assert.equal(update.deal, deal, label);
    assert.deepEqual(live.table, next, label);
  }
  const live = session({ version: 50, phase: 'settled', turn: -1 });
  assert.equal(live.shouldRefresh(9999), false);
  assert.equal(live.accept(table({ gameId: 'round-two', version: 1, phase: 'bid' }), 200).deal, true);
  assert.equal(live.table.game.version, 1);
});

test('offline tables poll, reject commands, and resynchronize without replaying voices', () => {
  const live = session({ target });
  live.offline = true;
  assert.equal(live.command('play', { cards: ['8C'] }), null);
  assert.equal(live.command('pass'), null);
  assert.equal(live.command('leave'), null);
  assert.equal(live.sending, false);
  assert.equal(live.shouldRefresh(1000), true);
  const recovered = live.accept(table({ target }), 1000);
  assert.equal(recovered.recovered, true);
  assert.ok(!recovered.event);
  assert.equal(live.offline, false);
  assert.equal(live.accept(table({ target }), 1001), null);

  live.offline = true;
  const caughtUp = live.accept(table({ version: 8, events: [played], target }), 1200);
  assert.equal(caughtUp.recovered, true);
  assert.equal(caughtUp.event, null);
  assert.equal(live.offline, false);
  assert.ok(live.command('pass'));
  const settled = session({ phase: 'settled', turn: -1 });
  settled.offline = true;
  assert.equal(settled.shouldRefresh(1000), true);
  assert.equal(settled.command('next'), null);
});

test('temporary leave is allowed while polling or offline but cannot drop a queued action', () => {
  const live = session({ target });
  live.refreshing = true;
  assert.equal(live.canInteract(true), true);
  assert.ok(live.command('play', { cards: ['8C'] }));
  assert.equal(live.canInteract(true), false);
  assert.equal(live.finishRequest({ action: 'refresh', table: table() }, 200), 'apply');
  assert.equal(live.canInteract(true), false);
  assert.equal(live.finishRequest({ action: 'play', error: 'NETWORK_ERROR' }, 300), 'apply');
  assert.equal(live.sending, false);
  assert.equal(live.canInteract(), false);
  assert.equal(live.canInteract(true), true);
  assert.equal(live.shouldRefresh(1599), false);
  assert.equal(live.shouldRefresh(1600), true);
  assert.equal(live.command('play', { cards: ['8C'] }), null);
});

test('temporary server failures back off, cap the delay and clear on an unchanged snapshot', () => {
  const live = session();
  let now = 1000;
  for (const [error, delay] of [
    ['INTERNAL_ERROR', 1300], ['TOO_MANY_REQUESTS', 2600], ['DATABASE_UNAVAILABLE', 5200],
    ['NETWORK_ERROR', 8000], ['UNEXPECTED_SERVER_ERROR', 8000],
  ]) {
    live.refreshing = true;
    live.finishRequest({ action: 'refresh', error }, now);
    assert.equal(live.offline, true);
    assert.equal(live.shouldRefresh(now + delay - 1), false);
    now += delay;
    assert.equal(live.shouldRefresh(now), true);
  }
  live.refreshing = true;
  assert.equal(live.finishRequest({ action: 'refresh', table: table() }, now), 'apply');
  assert.deepEqual(live.accept(table(), now), { recovered: true });
  assert.equal(live.canInteract(), true);
  assert.ok(live.command('play', { cards: ['8C'] }));
  live.finishRequest({ action: 'play', error: 'INTERNAL_ERROR' }, now);
  assert.equal(live.nextRefresh, now + 1300);
  assert.equal(live.offline, true);
  live.accept(table(), now + 1300);
  live.finishRequest({ action: 'play', error: 'INVALID_COMBO' }, now + 1400);
  assert.equal(live.canInteract(), true);
  assert.equal(live.shouldRefresh(now + 1400), true);
});

test('resume drains an old poll and command, then gets fresh time without playing stale audio', () => {
  const live = session({ target });
  live.refreshing = true;
  assert.ok(live.command('pass'));
  assert.equal(live.resume(), true);
  assert.equal(live.shouldRefresh(50000), false);
  const pending = table({ version: 8, events: [played] });
  assert.equal(live.finishRequest({ action: 'refresh', table: pending }, 50000), 'ignore');
  assert.equal(live.shouldRefresh(50000), false);
  assert.equal(live.finishRequest({ action: 'pass', table: pending }, 50001), 'ignore');
  assert.equal(live.shouldRefresh(50001), true);
  assert.equal(live.canInteract(), false);
  assert.equal(live.seconds(50001), 0);
  live.refreshing = true;
  const fresh = table({ version: 8, events: [played], deadline: 10500 });
  assert.equal(live.finishRequest({ action: 'refresh', table: fresh }, 50100), 'apply');
  const change = live.accept(fresh, 50100);
  assert.equal(change.recovered, true);
  assert.equal(change.event, null);
  assert.equal(live.seconds(50100), 1);
  assert.equal(live.canInteract(), true);
});

test('resume respects terminal replies, settled scores and offline practice', () => {
  assert.equal(new LiveSession().resume(), false);
  const active = session();
  assert.equal(active.resume(), true);
  assert.equal(active.shouldRefresh(150), true);
  active.refreshing = true;
  active.resume();
  assert.equal(active.finishRequest({ action: 'refresh', error: 'LOGIN_REQUIRED' }, 300), 'done');
  const settled = session({ phase: 'settled', turn: -1 });
  assert.equal(settled.resume(), false);
  assert.ok(settled.command('next'));
  assert.equal(settled.resume(), true);
  assert.equal(settled.finishRequest({ action: 'next', done: true }, 400), 'done');
});

test('call and rob follow seat order and the current phase determines the spoken action', () => {
  const auction = { rulesVersion: 3, phase: 'bid', landlord: null, kitty: [] };
  for (const [rob, bid, label, voice] of [
    [false, 0, '不叫', 'vo_no_call'], [false, 1, '叫地主', 'vo_call'],
    [true, 0, '不抢', 'vo_no_rob'], [true, 1, '抢地主', 'vo_rob'],
  ]) {
    const live = session({ ...auction, highBid: Number(rob) });
    assert.equal(bidName(bid, rob), label);
    assert.equal(decisionVoice({ action: 'bid', bid, rob }), voice);
    assert.equal(liveTip(live.table), rob ? '轮到你抢地主' : '轮到你叫地主');
    assert.equal(live.command('bid', { bid: 3 }), null);
    assert.equal(live.command('double', { factor: 2 }), null);
    assert.equal(JSON.parse(live.command('bid', { bid })).bid, bid);
  }
});

test('on reconnect only the first caller can take the last rob, including after two challenges', () => {
  const last = { rulesVersion: 3, phase: 'bid', turn: 1, finalRob: true, landlord: null,
    highBid: 1, bids: [1, 1, 1], multiplier: 4, kitty: [] };
  for (const bid of [0, 1]) {
    const live = session(last);
    assert.equal(myTurn(live.table), true);
    assert.equal(liveTip(live.table), '最后一次抢地主');
    assert.equal(live.command('double', { factor: 2 }), null);
    assert.equal(live.command('bid', { bid: 2 }), null);
    assert.deepEqual(JSON.parse(live.command('bid', { bid })), { gameId: 'round-one', version: 7, bid });
    assert.equal(live.command('bid', { bid }), null);
  }
  const waiting = session({ ...last, turn: 0 });
  assert.equal(liveTip(waiting.table), '等待抢地主');
  assert.equal(waiting.command('bid', { bid: 1 }), null);
});

test('the simultaneous factor choice is independent of turn, locked on submit and restored on reconnect', () => {
  const phase = { rulesVersion: 2, phase: 'double', turn: -1, doubles: [2, null, 4] };
  for (const factor of [1, 2, 4]) {
    const live = session(phase);
    assert.ok(myTurn(live.table));
    assert.equal(liveTip(live.table), '请选择倍数');
    for (const invalid of [undefined, 0, 1.5, 3, 5, '2']) assert.equal(live.command('double', { factor: invalid }), null);
    assert.equal(live.command('bid', { bid: 1 }), null);
    assert.equal(live.command('play', { cards: ['AS'] }), null);
    assert.equal(live.command('pass'), null);
    assert.equal(decisionVoice({ action: 'double', factor }), 'vo_double_' + factor);
    assert.deepEqual(JSON.parse(live.command('double', { factor })), { gameId: 'round-one', version: 7, factor });
    assert.equal(live.command('double', { factor }), null);
    const restored = session({ ...phase, doubles: [null, factor, 4] });
    assert.equal(myTurn(restored.table), false);
    assert.match(liveTip(restored.table), /等待/);
    assert.equal(restored.command('double', { factor }), null);
  }
});

test('legacy bid commands accept a pass or a higher integer and lock until the reply', () => {
  const auction = { phase: 'bid', highBid: 1, bids: [1, null, null], landlord: null, kitty: [] };
  const live = session(auction);
  for (const bid of [undefined, -1, 1, 1.5, 4, '2', NaN]) {
    assert.equal(live.command('bid', { bid }), null);
  }
  assert.equal(live.command('play', { cards: ['8C'] }), null);
  assert.equal(live.command('pass'), null);
  assert.equal(live.sending, false);
  assert.deepEqual(JSON.parse(live.command('bid', { bid: 2 })), {
    gameId: 'round-one', version: 7, bid: 2,
  });
  assert.equal(live.command('bid', { bid: 2 }), null);
  assert.equal(live.command('bid', { bid: 3 }), null);
  assert.equal(live.shouldRefresh(5000), false);
  assert.equal(JSON.parse(session(auction).command('bid', { bid: 0 })).bid, 0);
  assert.equal(JSON.parse(session(auction).command('bid', { bid: 3 })).bid, 3);
});

test('play, pass, next and leave honor the turn and send the current version only once', () => {
  assert.equal(new LiveSession().command('leave'), null);
  const other = session({ turn: 2, target });
  assert.equal(other.command('play', { cards: ['8C'] }), null);
  assert.equal(other.command('pass'), null);
  assert.ok(other.command('leave'));
  const lead = session();
  assert.equal(lead.command('pass'), null);
  assert.equal(lead.command('bid', { bid: 3 }), null);
  assert.equal(lead.command('next'), null);
  assert.equal(lead.command('play'), null);
  assert.equal(lead.command('play', { cards: [] }), null);
  const expected = { gameId: 'round-one', version: 7 };
  assert.deepEqual(JSON.parse(lead.command('play', { cards: ['8C'] })), { ...expected, cards: ['8C'] });
  assert.equal(lead.command('play', { cards: ['8C'] }), null);
  assert.equal(lead.sending, true);
  const following = session({ target });
  assert.deepEqual(JSON.parse(following.command('pass')), expected);
  assert.equal(following.command('pass'), null);
  const settled = session({ phase: 'settled', turn: -1 });
  assert.deepEqual(JSON.parse(settled.command('next')), expected);
  assert.equal(settled.command('next'), null);
});

test('swipe assistance follows only a known run, on our turn and outside pending submissions', () => {
  const run = { seat: 0, type: 'straight', cards: ['7S', '6D', '5S', '4D', '3H'] };
  const game = { target: run, rulesVersion: 1 };
  const live = session(game);
  live.refreshing = true;
  assert.deepEqual(live.swipeTarget(), run.cards);
  assert.ok(live.command('pass'));
  assert.equal(live.swipeTarget(), null);
  assert.deepEqual(session({ ...game, rulesVersion: 2 }).swipeTarget(), run.cards);
  assert.deepEqual(session({ ...game, rulesVersion: 3 }).swipeTarget(), run.cards);
  for (const change of [{ turn: 2 }, { phase: 'bid' }, { phase: 'double' }, { phase: 'settled' }, { rulesVersion: 4 },
    { rulesVersion: undefined }, { target }, { target: null }]) {
    assert.equal(session({ ...game, ...change }).swipeTarget(), null);
  }
  const pairs = { seat: 0, type: 'pairs', cards: ['6D', '6C', '5D', '5C', '4D', '4C'] };
  assert.deepEqual(session({ ...game, target: pairs }).swipeTarget(), pairs.cards);
});

test('a rejected stale turn blocks play and assistance until a current snapshot arrives', () => {
  for (const error of ['STALE_GAME', 'TURN_EXPIRED', 'NOT_YOUR_TURN', 'CARDS_NOT_OWNED', 'GAME_OVER']) {
    const game = { rulesVersion: 1, target: { seat: 0, type: 'straight', cards: ['7S', '6D', '5S', '4D', '3H'] } };
    const live = session(game);
    assert.ok(live.command('pass'));
    live.finishRequest({ action: 'pass', error }, 200);
    assert.equal(live.shouldRefresh(200), true);
    assert.equal(live.command('pass'), null);
    assert.equal(live.swipeTarget(), null);
    assert.equal(live.canInteract(true), true);
    assert.equal(live.accept(table({ ...game, version: 6 }), 210), null);
    assert.equal(live.canInteract(), false);
    const change = live.accept(table(game), 230);
    assert.ok(change.recovered);
    assert.deepEqual(live.swipeTarget(), game.target.cards);
    assert.ok(live.command('pass'));
  }
});

test('live tips describe the caller, available hints, errors and signed settlement', () => {
  assert.equal(player(table(), 1), '我');
  assert.equal(player(table(), 0), '小林');
  assert.equal(player(table(), 2), '白团');
  assert.equal(liveTip(table({ phase: 'bid', highBid: 0 })), '请选择叫分');
  assert.match(liveTip(table({ phase: 'bid', highBid: 2 })), /最高 2 分/);
  assert.equal(liveTip(table({ phase: 'bid', turn: 0 })), '等待叫分');
  assert.equal(liveTip(table({ turn: 2 })), '等待出牌');
  assert.equal(liveTip(table()), '请出牌');
  assert.equal(liveTip(table({ target })), '请出牌');
  assert.equal(liveTip(table({ target, hint: [] })), '要不起');
  const end = { phase: 'settled', turn: -1, winner: 0, spring: 'spring', scores: [8, -4, -4] };
  assert.match(liveTip(table(end)), /地主胜.*春天.*-4 分/);
  assert.match(liveTip(table({ ...end, winner: 2, spring: 'reverse', scores: [-8, 4, 4] })), /农民胜.*反春.*\+4 分/);
  assert.match(liveError('NETWORK_ERROR'), /重连/);
  assert.match(liveError('STALE_GAME'), /同步/);
  assert.match(liveError('CANNOT_PASS'), /领出/);
  assert.match(liveError('UNRECOGNIZED'), /同步/);
});
