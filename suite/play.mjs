import { createRequire } from 'node:module';
import { join } from 'node:path';
import { check, identifier, object, seat } from '../dealer/dist/types.js';

const require = createRequire(import.meta.url);
export function createPlayHandler(dealer, model, rulesPath) {
  const { newGame, act } = require(join(rulesPath, 'index.js'));
  const { choosePlay } = require(join(rulesPath, 'strategy.js'));
  const { deck, rankOf, sorted } = require(join(rulesPath, 'cards.js'));
  const value = card => { const r = rankOf(card); return r < 12 ? r + 3 : [17, 20, 30][r - 12]; };
  return async function play(body) {
    object(body); identifier(body.gameId); seat(body.seat); seat(body.landlordSeat);
    check(body.dealRound === undefined || body.dealRound === 1, 'REDRAW_REQUIRES_RAW_DECIDE', 422);
    check(Number.isInteger(body.state_version) && body.state_version >= 0, 'INVALID_VERSION');
    check(Array.isArray(body.history) && body.history.length <= 256, 'INVALID_HISTORY');
    check(body.request_id === undefined || (typeof body.request_id === 'string' && body.request_id.length >= 1 && body.request_id.length <= 128), 'INVALID_REQUEST_ID');
    const row = dealer.store.db.prepare('SELECT allocation,result_hash FROM games WHERE id=?').get(body.gameId);
    check(row, 'GAME_NOT_FOUND', 404); check(!row.result_hash, 'GAME_SETTLED', 409);
    const allocation = JSON.parse(row.allocation);
    const initial = allocation.cards;
    const game = newGame([false, false, false], 0);
    game.hands = initial.hands.map(h => [...h]);
    game.kitty = [...initial.kitty]; game.hands[body.landlordSeat] = sorted([...game.hands[body.landlordSeat], ...game.kitty]);
    game.phase = 'play'; game.turn = body.landlordSeat; game.landlord = body.landlordSeat;
    game.highBid = 1; game.deadline = 1000000000;
    // Validate the entire proposed history with the same card rules before any inference.
    for (const event of body.history) {
      object(event); seat(event.seat);
      check(event.seat === game.turn && game.phase === 'play', 'INVALID_HISTORY', 422);
      check(Array.isArray(event.action) && event.action.length <= 20
        && event.action.every(c => typeof c === 'string' && deck.includes(c)), 'INVALID_HISTORY', 422);
      try { act(game, event.seat, event.action.length ? 'play' : 'pass', { cards: event.action }, game.deadline - 1); }
      catch { check(false, 'ILLEGAL_HISTORY', 422); }
    }
    check(game.phase === 'play' && game.turn === body.seat, 'NOT_ACTING_SEAT', 409);
    const policies = dealer.policies(body.gameId, body.landlordSeat);
    const policy = policies[body.seat]; check(policy !== 'human', 'HUMAN_SEAT', 409);
    let action, modelTiming;
    if (policy === 'rules') {
      action = choosePlay(game.hands[body.seat], { seat: body.seat, landlord: game.landlord,
        counts: game.hands.map(h => h.length), target: game.target, kitty: game.kitty,
        played: body.history.flatMap(e => e.action) });
    } else {
      const ll = body.landlordSeat, rotate = s => (s - ll + 3) % 3;
      const answer = await model.decide({ request_id: body.request_id ?? body.gameId + '-' + body.state_version,
        state_version: body.state_version, seat: rotate(body.seat), mode: 'pure',
        deal: { first: initial.hands[ll].map(value), second: initial.hands[(ll + 1) % 3].map(value),
          third: initial.hands[(ll + 2) % 3].map(value), bottom: initial.kitty.map(value) },
        history: body.history.map(e => ({ seat: rotate(e.seat), action: e.action.map(value) })) });
      check(answer.state_version === body.state_version && answer.seat === rotate(body.seat), 'MODEL_VERSION_MISMATCH', 503);
      check(Array.isArray(answer.action) && answer.action.length <= 20, 'INVALID_MODEL_ACTION', 503);
      const available = [...game.hands[body.seat]];
      action = answer.action.map(rank => {
        const i = available.findIndex(c => value(c) === rank);
        check(i >= 0, 'MODEL_CARD_NOT_OWNED', 503); return available.splice(i, 1)[0];
      });
      modelTiming = answer.timing;
    }
    try { act(game, body.seat, action.length ? 'play' : 'pass', { cards: action }, game.deadline - 1); }
    catch { check(false, 'ILLEGAL_DECISION', 503); }
    return { gameId: body.gameId, request_id: body.request_id, state_version: body.state_version, seat: body.seat,
      action, policy, model: policy === 'net' ? 'HyperDou-Net v1.0' : 'current-rules', modelTiming,
      done: game.phase === 'settled', nextSeat: game.phase === 'settled' ? null : game.turn };
  };
}
