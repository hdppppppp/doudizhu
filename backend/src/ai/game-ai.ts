import { randomInt } from 'node:crypto';
import { advance, applyBotDecision, type GameState } from '../game';
import { deck, rankOf, sorted } from '../game/cards';
import type { Room } from '../rooms/room';
import { AiClient } from './client';
import type { AiMatch, AiPolicy } from './contracts';

const value = (card: string) => { const rank = rankOf(card); return rank < 12 ? rank + 3 : [17, 20, 30][rank - 12]; };
const probability = { casual: .25, standard: .6, expert: 1 };
function validDeck(hands: unknown, kitty: unknown): hands is string[][] {
  if (!Array.isArray(hands) || hands.length !== 3 || !hands.every(h => Array.isArray(h) && h.length === 17)
    || !Array.isArray(kitty) || kitty.length !== 3) return false;
  const cards: unknown[] = [...hands.flat(), ...kitty];
  return new Set(cards).size === 54 && cards.every(c => typeof c === 'string' && deck.includes(c));
}
export function rawDecision(game: GameState, seat: number) {
  if (game.landlord === null) throw new Error('NO_LANDLORD');
  const ll = game.landlord, rotate = (s: number) => (s - ll + 3) % 3;
  const history = game.events.filter(e => e.deal === game.deal && (e.action === 'play' || e.action === 'pass'));
  const hands = game.hands.map((hand, s) => [...hand, ...history.filter(e => e.seat === s).flatMap(e => e.cards ?? [])]);
  hands[ll] = hands[ll].filter(c => !game.kitty.includes(c));
  if (!validDeck(hands, game.kitty)) throw new Error('INVALID_RECONSTRUCTED_DECK');
  return { request_id: game.gameId + '-' + game.version, state_version: game.version, seat: rotate(seat), mode: 'pure',
    deal: { first: hands[ll].map(value), second: hands[(ll + 1) % 3].map(value),
      third: hands[(ll + 2) % 3].map(value), bottom: game.kitty.map(value) },
    history: history.map(e => ({ seat: rotate(e.seat), action: (e.cards ?? []).map(value) })) };
}
export class GameAi {
  constructor(readonly client: AiClient = new AiClient()) {}
  async prepare(room: Room, now: number) {
    const game = room.game;
    if (!game || game.ai || !this.client.enabled || !game.computers.some(Boolean)) return;
    const humanSeat = game.computers.findIndex(c => !c);
    if (humanSeat < 0) return;
    const userId = game.participants?.[humanSeat]?.userId ?? room.seats[humanSeat]?.userId;
    if (!userId) return;
    const context: AiMatch = { version: 1, userId, humanSeat, profile: this.client.config.profile,
      allocated: false, degraded: false, modelActions: 0, ruleActions: 0, fallbacks: 0 };
    game.ai = context; game.externalBots = true;
    // Allocation happens before the first snapshot and only in private one-human games.
    if (!game.quick || game.rulesVersion !== 3 || game.computers.filter(Boolean).length !== 2) return;
    try {
      const answer = await this.client.post('/v1/deals', { gameId: game.gameId, userId, humanSeat, mode: 'quick',
        computers: game.computers, rulesVersion: game.rulesVersion, profile: context.profile });
      if (answer.gameId !== game.gameId || answer.userId !== userId || answer.humanSeat !== humanSeat
        || answer.dealRound !== 1 || !validDeck(answer.cards?.hands, answer.cards?.kitty)) throw new Error('INVALID_ALLOCATION');
      game.hands = answer.cards.hands.map((hand: string[]) => sorted(hand));
      game.kitty = [...answer.cards.kitty];
      const replayDeal = game.replay?.deals.find(deal => deal.deal === game.deal);
      if (replayDeal) {
        replayDeal.hands = game.hands.map(hand => [...hand]);
        replayDeal.kitty = [...game.kitty];
      }
      if (Number.isInteger(answer.cards.openingSeat) && answer.cards.openingSeat >= 0 && answer.cards.openingSeat <= 2) {
        game.turn = answer.cards.openingSeat;
      }
      game.deadline = now + (game.computers[game.turn] ? 1000 : 10000);
      context.allocated = true;
    } catch { context.degraded = true; }
  }
  private async policy(game: GameState): Promise<AiPolicy> {
    const context = game.ai!;
    if (!context.policies) {
      if (context.allocated) {
        try {
          const result = await this.client.post('/v1/policies', { gameId: game.gameId, landlordSeat: game.landlord });
          const policies: unknown = result.policies;
          if (result.gameId !== game.gameId || !Array.isArray(policies) || policies.length !== 3
            || !policies.every(p => ['human', 'net', 'rules'].includes(p))
            || policies[context.humanSeat] !== 'human'
            || policies.some((p, s) => s !== context.humanSeat && p === 'human')) throw new Error('INVALID_POLICIES');
          context.policies = policies as AiPolicy[];
        } catch { context.degraded = true; }
      }
      context.policies ??= game.computers.map((bot, seat) => !bot ? 'human'
        : context.humanSeat !== game.landlord && seat !== game.landlord ? 'net'
          : randomInt(1000000) < probability[context.profile] * 1000000 ? 'net' : 'rules');
    }
    return context.policies[game.turn];
  }
  async progress(game: GameState, now: number) {
    while (game.phase !== 'settled' && game.deadline <= now) {
      advance(game, now);
      if (game.phase !== 'play' || !game.externalBots || !game.computers[game.turn] || game.deadline > now) break;
      const expected = { gameId: game.gameId, version: game.version, seat: game.turn, deal: game.deal };
      const context = game.ai;
      const overdue = now - game.deadline > 5000;
      let action: string[] | undefined;
      let usedNet = false;
      if (context && this.client.enabled && !overdue) {
        try {
          if (await this.policy(game) === 'net') {
            const history = game.events.filter(e => e.deal === game.deal && (e.action === 'play' || e.action === 'pass'));
            const unified = context.allocated && game.deal === 1;
            const raw = unified ? null : rawDecision(game, expected.seat);
            const answer = await this.client.post(unified ? '/v1/play' : '/v1/decide', unified ? {
              gameId: game.gameId, request_id: game.gameId + '-' + game.version, state_version: game.version,
              seat: game.turn, landlordSeat: game.landlord, dealRound: 1,
              history: history.map(e => ({ seat: e.seat, action: e.cards ?? [] })),
            } : raw);
            if (answer.state_version !== expected.version || answer.seat !== (unified ? expected.seat : raw!.seat)
              || !Array.isArray(answer.action) || answer.action.length > 20) throw new Error('INVALID_AI_DECISION');
            if (unified) {
              if (answer.gameId !== game.gameId || answer.policy !== 'net'
                || !answer.action.every((c: unknown) => typeof c === 'string' && deck.includes(c))) throw new Error('INVALID_AI_DECISION');
              action = [...answer.action];
            } else {
              const available = [...game.hands[expected.seat]];
              action = answer.action.map((rank: unknown) => {
                const index = available.findIndex(c => value(c) === rank);
                if (index < 0) throw new Error('AI_CARD_NOT_OWNED');
                return available.splice(index, 1)[0];
              });
            }
            usedNet = true;
          }
        } catch { context.degraded = true; context.fallbacks++; }
      } else if (context) { context.degraded = true; context.fallbacks++; }
      const applied = applyBotDecision(game, expected, action, overdue ? game.deadline : Math.max(now, Date.now()));
      if (!applied.applied) break;
      if (context) {
        if (usedNet && !applied.fallback) context.modelActions++;
        else context.ruleActions++;
        if (applied.fallback) { context.degraded = true; context.fallbacks++; }
      }
    }
  }
}
