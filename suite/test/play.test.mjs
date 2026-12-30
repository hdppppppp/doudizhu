import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { fixture, request } from '../../dealer/test/helpers.mjs';
import { createPlayHandler } from '../play.mjs';

const require = createRequire(import.meta.url);
const { newGame, act } = require('../../backend/dist/game/index.js');
const { sorted, rankOf } = require('../../backend/dist/game/cards.js');
const { choosePlay } = require('../../backend/dist/game/strategy.js');
const value = c => { const r = rankOf(c); return r < 12 ? r + 3 : [17, 20, 30][r - 12]; };
const rulesPath = fileURLToPath(new URL('../../backend/dist/game/', import.meta.url));

test('unified play rotates landlord and history, returns physical IDs, validates complete game', async t => {
  const f = await fixture(t), input = request(undefined, { profile: 'expert' });
  const allocated = f.dealer.allocate(input), ll = 1, game = newGame([false, false, false], 0);
  game.hands = allocated.cards.hands.map(h => [...h]); game.kitty = [...allocated.cards.kitty];
  game.hands[ll] = sorted([...game.hands[ll], ...game.kitty]); game.landlord = ll;
  game.phase = 'play'; game.turn = ll; game.highBid = 1; game.deadline = 1000000000;
  const history = []; let calls = 0;
  const model = { async decide(body) {
    calls++; assert.equal(body.seat, (game.turn - ll + 3) % 3);
    assert.deepEqual(body.deal.first, allocated.cards.hands[ll].map(value));
    assert.deepEqual(body.deal.bottom, allocated.cards.kitty.map(value));
    assert.equal(body.history.length, history.length);
    const action = choosePlay(game.hands[game.turn], { seat: game.turn, landlord: ll,
      counts: game.hands.map(h => h.length), target: game.target, kitty: game.kitty, played: history.flatMap(e => e.action) });
    return { seat: body.seat, state_version: body.state_version, action: action.map(value) };
  } };
  const play = createPlayHandler(f.dealer, model, rulesPath);
  while (game.phase !== 'settled' && history.length < 256) {
    const seat = game.turn;
    const action = seat === input.humanSeat ? choosePlay(game.hands[seat], { seat, landlord: ll,
      counts: game.hands.map(h => h.length), target: game.target, kitty: game.kitty, played: history.flatMap(e => e.action) })
      : (await play({ gameId: input.gameId, state_version: history.length, seat, landlordSeat: ll, history })).action;
    act(game, seat, action.length ? 'play' : 'pass', { cards: action }, game.deadline - 1);
    history.push({ seat, action });
  }
  assert.equal(game.phase, 'settled'); assert.ok(calls > 0);
  await assert.rejects(play({ gameId: input.gameId, state_version: 1, seat: 0, landlordSeat: ll,
    history: [{ seat: ll, action: ['bad-card'] }] }), /INVALID_HISTORY/);
});
test('fixed rules strategy executes inside suite without invoking model', async t => {
  const f = await fixture(t, 15, { random: () => 0.99 });
  const input = request(), allocated = f.dealer.allocate(input);
  const play = createPlayHandler(f.dealer, { decide() { throw new Error('SHOULD_NOT_CALL_NET'); } }, rulesPath);
  const result = await play({ gameId: input.gameId, state_version: 4, seat: 1, landlordSeat: 1, history: [] });
  assert.equal(result.policy, 'rules'); assert.ok(result.action.length > 0);
  await assert.rejects(play({ gameId: input.gameId, state_version: 1, seat: 1, landlordSeat: 1,
    history: [], dealRound: 2 }), /REDRAW_REQUIRES_RAW_DECIDE/);
});
