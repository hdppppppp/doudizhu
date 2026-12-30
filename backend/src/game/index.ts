import { randomInt, randomUUID } from 'node:crypto';
import { chooseBid, suggest } from './bot';
import { beats, deck, identify, rankOf, sorted, type Combo, type Pattern } from './cards';
import { chooseCall, chooseDouble, choosePlay } from './strategy';
import { newProps, unseenCounts, type PropId, type SeatProps } from './props';
import type { AiMatch } from '../ai/contracts';

export class GameError extends Error {
  readonly code: string;

  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export type Action = 'bid' | 'double' | 'play' | 'pass' | 'use-prop' | 'reveal';
export interface Payload {
  bid?: number;
  factor?: number;
  cards?: string[];
  prop?: PropId;
}

export interface GameEvent extends Payload {
  version: number;
  deal: number;
  seat: number;
  action: Action;
  rob?: boolean;
  type?: Combo;
  remaining: number;
  auto: boolean;
  at: number;
}

// Private archive data. Never include this in an active player's view().
export interface GameReplay {
  version: 1;
  deals: { deal: number; hands: string[][]; kitty: string[]; at: number }[];
  steps: {
    event: GameEvent | { action: 'takeover'; seat: number; at: number };
    deal: number; phase: GameState['phase']; landlord: number | null; multiplier: number;
  }[];
}

interface Target extends Pattern {
  seat: number;
  cards: string[];
}

// Persist the complete state only in server storage. Project a player's
// snapshot explicitly below so private fields added later stay private.
export interface GameState {
  gameId: string;
  rulesVersion: number;
  version: number;
  phase: 'bid' | 'double' | 'play' | 'settled';
  computers: boolean[];
  turn: number;
  deadline: number;
  deal: number;
  hands: string[][];
  kitty: string[];
  bids: (number | null)[];
  highBid: number;
  // Set only while the first caller is deciding whether to reclaim the kitty.
  finalRob?: { leader: number };
  doubles: (number | null)[];
  doubling?: { version: number; due: number[] };
  landlord: number | null;
  target: Target | null;
  plays: number[];
  bombs: number;
  multiplier: number;
  spring: 'spring' | 'reverse' | null;
  winner: number | null;
  scores: number[];
  events: GameEvent[];
  replay?: GameReplay;
  // Absent on older saved games, which finish with their original rules.
  props?: SeatProps[];
  revealed?: boolean[];
  // Private server metadata, intentionally omitted by view().
  externalBots?: true;
  ai?: AiMatch;
}

function checkSeat(seat: number) {
  if (!Number.isInteger(seat) || seat < 0 || seat > 2) throw new GameError('INVALID_SEAT');
}

function deal(game: GameState, now: number) {
  const cards = [...deck];
  for (let i = cards.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  game.deal++;
  game.hands = [0, 17, 34].map(start => sorted(cards.slice(start, start + 17)));
  game.kitty = cards.slice(51);
  game.turn = randomInt(3);
  game.bids = [null, null, null];
  game.doubles = [null, null, null];
  game.revealed?.fill(false);
  game.multiplier = 1;
  game.replay?.deals.push({ deal: game.deal, hands: game.hands.map(hand => [...hand]),
    kitty: [...game.kitty], at: now });
}

function recordStep(game: GameState, event: GameReplay['steps'][number]['event']) {
  const captured = 'cards' in event && event.cards ? { ...event, cards: [...event.cards] } : { ...event };
  game.replay?.steps.push({ event: captured, deal: game.deal, phase: game.phase,
    landlord: game.landlord, multiplier: game.multiplier });
}

function turnDuration(game: GameState): number {
  if (!game.computers[game.turn]) return game.phase === 'bid' ? 10000 : 20000;
  const last = game.events.at(-1);
  if (last?.action !== 'play') return 1000;
  // Allow the mobile client to finish the previous move. A low-card line
  // follows the combination call and can run until 2.62 s after a rocket.
  if (last.remaining <= 2) return 3000;
  switch (last.type) {
    case 'bomb': case 'rocket': return 1700;
    case 'triple': case 'tripleSingle': case 'triplePair':
    case 'planeSingles': case 'planePairs': case 'fourPairs': return 1350;
    case 'single': return 1150;
    default: return 1000;
  }
}

export function newGame(computers: boolean[], now: number): GameState {
  if (computers.length !== 3 || computers.some(flag => typeof flag !== 'boolean')) {
    throw new GameError('INVALID_SEAT');
  }
  const game: GameState = {
    gameId: randomUUID(), rulesVersion: 3, version: 1, phase: 'bid',
    computers: [...computers], turn: 0, deadline: 0, deal: 0, hands: [], kitty: [],
    bids: [], highBid: 0, doubles: [], landlord: null, target: null, plays: [0, 0, 0],
    bombs: 0, multiplier: 1, spring: null, winner: null, scores: [0, 0, 0], events: [],
    props: computers.map(() => newProps()),
    revealed: [false, false, false],
    replay: { version: 1, deals: [], steps: [] },
  };
  deal(game, now);
  game.deadline = now + turnDuration(game);
  return game;
}

function bid(game: GameState, seat: number, value: number | undefined, now: number) {
  // An in-progress room keeps the auction rules it started with.
  const legacy = game.rulesVersion === 1;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > (legacy ? 3 : 1)
    || (legacy && value > 0 && value <= game.highBid)) throw new GameError('INVALID_BID');

  // The opening call sets the base score. Only an affirmative rob doubles it.
  if (game.rulesVersion === 3 && game.highBid && value) game.multiplier *= 2;
  if (game.finalRob) {
    // Keep bids as the three first-round responses. The fourth decision has
    // its own public event, even when the original caller declines.
    const landlord = value ? seat : game.finalRob.leader;
    delete game.finalRob;
    return awardKitty(game, landlord, now);
  }

  game.bids[seat] = value;
  game.highBid = Math.max(game.highBid, value);
  game.turn = (seat + 1) % 3;
  if (value !== 3 && game.bids.includes(null)) return;
  if (!game.highBid && game.deal < 3) {
    deal(game, now);
    return;
  }
  // After a full lap, turn points to the opener. Skip earlier non-callers
  // when choosing who gets the last word, including across seat 2 -> 0.
  const order = [game.turn, (seat + 2) % 3, seat];
  const bidders = order.filter(s => game.bids[s] === game.highBid);
  const leader = game.highBid ? bidders[bidders.length - 1] : game.turn;
  if (game.rulesVersion === 3 && game.highBid && bidders.length > 1) {
    game.finalRob = { leader };
    game.turn = bidders[0];
    return;
  }
  awardKitty(game, leader, now);
}

function awardKitty(game: GameState, landlord: number, now: number) {
  // Three silent auctions in a row: the opener takes the kitty for one point.
  game.highBid ||= 1;
  game.landlord = landlord;
  game.hands[landlord] = sorted([...game.hands[landlord], ...game.kitty]);
  if (game.rulesVersion === 1) {
    game.turn = landlord;
    game.phase = 'play';
    return;
  }
  game.phase = 'double';
  game.turn = -1;
  let bots = 0;
  game.doubling = {
    version: game.version + 1,
    due: game.computers.map(bot => now + (bot ? ++bots * 1200 : 10000)),
  };
}

function pendingDeadlines(game: GameState) {
  return game.doubling!.due.filter((_, seat) => game.doubles[seat] === null);
}

function chooseFactor(game: GameState, seat: number, factor: number | undefined) {
  if (game.doubles[seat] !== null) throw new GameError('ALREADY_DOUBLED');
  if (factor !== 1 && factor !== 2 && factor !== 4) throw new GameError('INVALID_DOUBLE');
  if (factor === 4 && game.props) {
    if (game.props[seat].superDouble < 1) throw new GameError('PROP_EMPTY');
    game.props[seat].superDouble--;
  }
  game.doubles[seat] = factor;
  game.multiplier *= factor;
  if (!game.doubles.includes(null)) {
    delete game.doubling;
    game.phase = 'play';
    game.turn = game.landlord!;
  }
}

function settle(game: GameState, winner: number) {
  const landlord = game.landlord!;
  if (winner === landlord) {
    if (game.plays.every((n, seat) => seat === landlord || !n)) game.spring = 'spring';
  } else if (game.plays[landlord] === 1) {
    game.spring = 'reverse';
  }
  if (game.spring) game.multiplier *= 2;
  const unit = game.highBid * game.multiplier * (winner === landlord ? 1 : -1);
  game.scores = game.plays.map((_, seat) => seat === landlord ? 2 * unit : -unit);
  game.winner = winner;
  game.phase = 'settled';
  game.turn = -1;
}

function play(game: GameState, seat: number, cards: string[] | undefined): Target {
  if (!Array.isArray(cards) || !cards.length || cards.length > 20
    || new Set(cards).size !== cards.length || cards.some(card => rankOf(card) < 0)) {
    throw new GameError('INVALID_CARDS');
  }
  const hand = game.hands[seat];
  if (cards.some(card => !hand.includes(card))) throw new GameError('CARDS_NOT_OWNED');
  const pattern = identify(cards, game.target);
  if (!pattern) throw new GameError('INVALID_COMBO');
  if (game.target && !beats(pattern, game.target)) throw new GameError('CANNOT_BEAT');

  game.hands[seat] = hand.filter(card => !cards.includes(card));
  game.target = { ...pattern, seat, cards: sorted(cards) };
  game.plays[seat]++;
  if (pattern.type === 'bomb' || pattern.type === 'rocket') {
    game.bombs++;
    game.multiplier *= 2;
  }
  if (!game.hands[seat].length) settle(game, seat);
  else game.turn = (seat + 1) % 3;
  return game.target;
}

function apply(game: GameState, action: Action, payload: Payload, now: number, auto: boolean, seat = game.turn) {
  const event: GameEvent = {
    version: game.version + 1, deal: game.deal, seat, action, remaining: game.hands[seat].length,
    auto, at: now,
  };
  if (game.phase === 'bid' && action === 'bid') {
    if (game.rulesVersion !== 1) event.rob = game.highBid > 0;
    bid(game, seat, payload?.bid, now);
    event.bid = payload.bid;
  } else if (game.phase === 'double' && action === 'double') {
    chooseFactor(game, seat, payload?.factor);
    event.factor = payload.factor;
  } else if (game.phase === 'play' && action === 'play') {
    const target = play(game, seat, payload?.cards);
    event.type = target.type;
    event.cards = [...target.cards];
    event.remaining = game.hands[seat].length;
  } else if (game.phase === 'play' && action === 'pass') {
    if (!game.target) throw new GameError('CANNOT_PASS');
    game.turn = (seat + 1) % 3;
    if (game.target.seat === game.turn) game.target = null;
  } else {
    throw new GameError('INVALID_ACTION');
  }
  game.version++;
  game.events.push(event);
  recordStep(game, event);
  // Wake for each bot independently without shortening the human countdown.
  game.deadline = game.phase === 'double' ? Math.min(...pendingDeadlines(game)) :
    game.turn === -1 ? 0 : now + turnDuration(game);
}

function revealOffer(game: GameState, seat: number): 0 | 2 | 3 {
  if (!game.revealed || game.revealed[seat] || game.computers[seat]) return 0;
  if (game.phase === 'bid' && !game.highBid && game.bids[seat] === null) return 3;
  if (game.phase === 'double' && game.doubles[seat] === null) return 2;
  return 0;
}

export function act(game: GameState, seat: number, action: Action, payload: Payload, now: number): void {
  checkSeat(seat);
  if (game.phase === 'settled') throw new GameError('GAME_OVER');
  if (action === 'reveal') {
    if (game.computers[seat]) throw new GameError('NOT_YOUR_TURN');
    if (!game.revealed) throw new GameError('REVEAL_UNAVAILABLE');
    if (game.revealed[seat]) throw new GameError('ALREADY_REVEALED');
    const factor = revealOffer(game, seat);
    if (!factor) throw new GameError('REVEAL_CLOSED');
    if (now >= (game.doubling?.due[seat] ?? game.deadline)) throw new GameError('TURN_EXPIRED');
    game.revealed[seat] = true;
    game.multiplier *= factor;
    game.version++;
    game.events.push({ version: game.version, deal: game.deal, seat, action, factor,
      remaining: game.hands[seat].length, auto: false, at: now });
    recordStep(game, game.events[game.events.length - 1]);
    // Revealing is independent of bidding/doubling choices and never extends a turn.
    return;
  }
  if (action === 'use-prop') {
    if (game.computers[seat]) throw new GameError('NOT_YOUR_TURN');
    if (payload?.prop !== 'recorder') throw new GameError('INVALID_PROP');
    const props = game.props?.[seat];
    if (!props) throw new GameError('PROP_UNAVAILABLE');
    if (props.recorderActive) throw new GameError('PROP_ALREADY_USED');
    if (props.recorder < 1) throw new GameError('PROP_EMPTY');
    props.recorder--;
    props.recorderActive = true;
    game.version++;
    game.events.push({ version: game.version, deal: game.deal, seat, action, prop: 'recorder',
      remaining: game.hands[seat].length, auto: false, at: now });
    recordStep(game, game.events[game.events.length - 1]);
    // Prop use never changes the current turn, target, multiplier or deadline.
    return;
  }
  if (game.computers[seat] || (game.phase !== 'double' && seat !== game.turn)) throw new GameError('NOT_YOUR_TURN');
  if (now >= (game.doubling?.due[seat] ?? game.deadline)) throw new GameError('TURN_EXPIRED');
  apply(game, action, payload, now, false, seat);
}

export function hint(game: GameState, seat: number): string[] {
  checkSeat(seat);
  if (game.phase !== 'play' || game.turn !== seat) return [];
  return suggest(game.hands[seat], game.target);
}

function botPlay(game: GameState, seat: number): string[] {
  const played: string[] = [];
  for (const event of game.events) {
    if (event.deal === game.deal && event.cards) played.push(...event.cards);
  }
  return choosePlay(game.hands[seat], {
    seat, landlord: game.landlord!, counts: game.hands.map(hand => hand.length),
    target: game.target, kitty: game.kitty, played,
  });
}

export function advance(game: GameState, now: number): void {
  // Apply at each original deadline, so a stalled connection or process restart
  // cannot pause the table. Every two passes force a lead and a smaller hand.
  while (game.phase !== 'settled' && game.deadline <= now) {
    if (game.phase === 'double') {
      const seat = game.doubling!.due.findIndex((due, i) => due === game.deadline && game.doubles[i] === null);
      const robs = game.events.filter(e => e.deal === game.deal && e.rob && e.bid).length;
      const factor = game.computers[seat]
        ? chooseDouble(game.hands[seat], seat === game.landlord, game.kitty, robs) : 1;
      apply(game, 'double', { factor }, game.deadline, true, seat);
      continue;
    }
    const seat = game.turn;
    const hand = game.hands[seat];
    const computer = game.computers[seat];
    if (game.phase === 'play' && computer && game.externalBots) return;
    if (game.phase === 'bid') {
      const value = !computer ? 0 : game.rulesVersion === 3
        ? chooseCall(hand, game.highBid > 0, !!game.finalRob) : chooseBid(hand, game.highBid);
      apply(game, 'bid', { bid: game.rulesVersion === 1 ? value : Math.min(value, 1) }, game.deadline, true);
    } else {
      const cards = computer ? botPlay(game, seat) : game.target ? [] : [hand[hand.length - 1]];
      apply(game, cards.length ? 'play' : 'pass', { cards }, game.deadline, true);
    }
  }
}

export function applyBotDecision(game: GameState, expected: { gameId: string; version: number; seat: number; deal: number },
  cards: string[] | undefined, now: number): { applied: boolean; fallback: boolean } {
  if (game.gameId !== expected.gameId || game.version !== expected.version || game.deal !== expected.deal
    || game.turn !== expected.seat || game.phase !== 'play' || !game.computers[expected.seat] || game.deadline > now) {
    return { applied: false, fallback: false };
  }
  if (cards !== undefined) {
    try {
      apply(game, cards.length ? 'play' : 'pass', { cards }, now, true);
      return { applied: true, fallback: false };
    } catch (error) { if (!(error instanceof GameError)) throw error; }
  }
  const fallback = botPlay(game, expected.seat);
  apply(game, fallback.length ? 'play' : 'pass', { cards: fallback }, now, true);
  return { applied: true, fallback: cards !== undefined };
}

export function takeOver(game: GameState, seat: number, now: number): void {
  checkSeat(seat);
  advance(game, now);
  if (game.phase === 'settled' || game.computers[seat]) return;
  game.computers[seat] = true;
  game.version++;
  recordStep(game, { action: 'takeover', seat, at: now });
  if (game.doubling && game.doubles[seat] === null) {
    game.doubling.due[seat] = Math.min(game.doubling.due[seat], now + 1200);
    game.deadline = Math.min(...pendingDeadlines(game));
  }
  if (game.turn === seat) game.deadline = Math.min(game.deadline, now + turnDuration(game));
}

export function view(game: GameState, seat: number, now: number) {
  checkSeat(seat);
  const revealFactor = now < (game.doubling?.due[seat] ?? game.deadline) ? revealOffer(game, seat) : 0;
  return {
    gameId: game.gameId, rulesVersion: game.rulesVersion, version: game.version, phase: game.phase,
    turn: game.turn, landlord: game.landlord, highBid: game.highBid, bids: [...game.bids], deal: game.deal,
    finalRob: !!game.finalRob,
    doubles: [...(game.doubles ?? [null, null, null])],
    kitty: game.phase === 'bid' ? [] : [...game.kitty],
    hand: [...game.hands[seat]], counts: game.hands.map(hand => hand.length),
    canReveal: revealFactor > 0, revealFactor,
    ...(game.revealed ? { revealed: [...game.revealed],
      revealedHands: game.hands.map((hand, i) => game.revealed![i] ? [...hand] : null) } : {}),
    ...(game.props ? { props: { ...game.props[seat] } } : {}),
    ...(game.props?.[seat].recorderActive ? { recorder: unseenCounts(game.hands[seat], game.deal, game.events) } : {}),
    ...(game.phase === 'settled' ? { remainingHands: game.hands.map(hand => [...hand]) } : {}),
    target: game.target && { ...game.target, cards: [...game.target.cards] },
    deadline: game.doubling ? Math.max(...pendingDeadlines(game)) : game.deadline,
    serverTime: now, bombs: game.bombs, multiplier: game.multiplier,
    winner: game.winner, spring: game.spring, scores: [...game.scores],
    events: game.events.map(event => event.cards ? { ...event, cards: [...event.cards] } : { ...event }),
  };
}

export type GameView = ReturnType<typeof view>;
