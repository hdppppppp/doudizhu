import { group } from './bot';
import { ace, beats, bigJoker, identify, rankOf, smallJoker, sorted, type Pattern } from './cards';
import { planHand, type Move } from './plan';

// The auction cannot see the kitty. Evaluate both control and the cost of
// getting rid of the hand, so a pile of loose cards isn't worth a long run.
function strength(hand: readonly string[]) {
  const plan = planHand(hand);
  const n = plan.groups.map(g => g.length);
  const control = 3 * n[bigJoker] + 2 * n[smallJoker] + 1.1 * n[ace + 1] + .45 * n[ace]
    + 3.5 * n.filter(count => count === 4).length;
  return control + (540 - plan.cost()) / 95;
}

export function chooseCall(hand: readonly string[], rob: boolean, finalRob: boolean): number {
  return Number(strength(hand) >= (finalRob ? 5.8 : rob ? 5.3 : 3.6));
}

export function chooseDouble(hand: readonly string[], landlord: boolean, kitty: readonly string[], robs: number) {
  // The landlord now has twenty cards. Farmers can discount publicly
  // revealed high cards, but cannot see the landlord's other cards.
  let score = strength(hand) - .3 * robs;
  if (landlord) score -= 1.4;
  else for (const card of kitty) {
    const r = rankOf(card);
    if (r >= smallJoker) score -= 1;
    else if (r === ace + 1) score -= .5;
  }
  return score >= 8.5 ? 4 : score >= 5.4 ? 2 : 1;
}

interface Table {
  seat: number;
  landlord: number;
  counts: readonly number[];
  target: (Pattern & { seat: number }) | null;
  kitty: readonly string[];
  played: readonly string[];
}

// An upper bound: check the main ranks and run length before looking for
// attachments. A negative result rules out this type of reply completely.
function higherBody(p: Pattern, pool: number[]) {
  if (p.type === 'rocket') return false;
  const copies = p.type === 'single' || p.type === 'straight' ? 1
    : p.type === 'pair' || p.type === 'pairs' ? 2
    : p.type === 'fourSingles' || p.type === 'fourPairs' || p.type === 'bomb' ? 4 : 3;
  const run = p.type === 'straight' ? p.length : p.type === 'pairs' ? p.length / 2
    : p.type === 'plane' ? p.length / 3 : p.type === 'planeSingles' ? p.length / 4
    : p.type === 'planePairs' ? p.length / 5 : 1;
  let consecutive = 0;
  for (let r = p.rank - run + 2; r <= (run === 1 ? bigJoker : ace); r++) {
    consecutive = pool[r] >= copies ? consecutive + 1 : 0;
    if (consecutive >= run) return true;
  }
  return false;
}

function mayBeat(p: Pattern, pool: number[], size: number) {
  if (p.type === 'rocket') return false;
  if (size >= 2 && pool[smallJoker] && pool[bigJoker]) return true;
  if (size >= 4 && p.type !== 'bomb' && pool.includes(4)) return true;
  return size >= p.length && higherBody(p, pool);
}

// The unknown pool may include a partner's cards. Never assume which
// player holds them, unless public unplayed kitty cards explain the full hand.
function threats(own: number[], table: Table, opponents: number[]) {
  const { counts, landlord, kitty, played } = table;
  const outside = own.map((n, r) => (r >= smallJoker ? 1 : 4) - n);
  for (const card of played) outside[rankOf(card)]--;
  const known = opponents.includes(landlord) ? kitty.filter(c => !played.includes(c)) : [];
  const fullyKnown = counts[landlord] === known.length && known.length > 0;
  const last = fullyKnown ? identify(known) : null;
  if (fullyKnown) {
    outside.fill(0);
    for (const card of known) outside[rankOf(card)]++;
  }
  const maximum = Math.max(...opponents.map(s => counts[s]));
  return {
    // A hypothetical rocket prevents a guaranteed win, but don't waste
    // a bomb covering a partner's pair of twos just because it might exist.
    canFinish: (p: Pattern) => fullyKnown ? !!last && beats(last, p)
      : opponents.some(s => counts[s] === p.length) && higherBody(p, outside),
    safe: (p: Pattern) => !mayBeat(p, outside, maximum),
  };
}

function breaksTrump(move: Move, groups: string[][]) {
  if (move.type === 'rocket' || move.type === 'bomb') return false;
  if (groups[smallJoker].length && groups[bigJoker].length
    && move.ranks.some(r => r >= smallJoker)) return true;
  return move.ranks.some(r => groups[r].length === 4);
}

export function choosePlay(hand: readonly string[], table: Table): string[] {
  const { seat, landlord, counts, target } = table;
  const finish = identify(hand, target);
  if (finish && (!target || beats(finish, target))) return sorted(hand);
  const groups = group(hand);
  const own = groups.map(g => g.length);
  if (target && !mayBeat(target, own, hand.length)) return [];

  const next = (seat + 1) % 3;
  const farmer = seat !== landlord;
  const rivals = farmer ? [landlord] : [next, (next + 1) % 3];
  const danger = Math.min(...rivals.map(s => counts[s]));
  const partnerLed = farmer && target && target.seat !== landlord;
  const threat = threats(own, table, rivals);
  // If the landlord has already passed, let the other farmer lead again.
  // Otherwise cover a vulnerable teammate only when the landlord can go out.
  if (partnerLed && (next !== landlord || !threat.canFinish(target))) return [];

  const plan = planHand(hand, groups);
  const choices = target ? plan.moves.filter(m => beats(m, target)) : plan.moves;
  if (!choices.length) return [];
  const urgent = danger <= 2 || !!target && threat.canFinish(target);
  const feed = farmer && next !== landlord && counts[next] <= 2;
  let best: Move | undefined;
  let block: Move | undefined;
  let relay: Move | undefined;
  let cost = !target || urgent ? Infinity : plan.cost() + (danger <= 4 ? 60 : 25);
  for (const move of choices) {
    const trump = move.type === 'bomb' || move.type === 'rocket';
    const lastPlay = move.leavesOnePlay;
    const safe = threat.safe(move);
    const single = move.type === 'single';
    const pair = move.type === 'pair';
    if (lastPlay && safe) return plan.cards(move);
    // Avoid feeding a rival a last single/pair. With no other option,
    // block as high as possible, even at the cost of splitting a run.
    const atRisk = threat.canFinish(move);
    if ((single || pair) && atRisk) {
      if (!block || move.length > block.length || move.length === block.length && move.rank > block.rank) {
        block = move;
      }
      continue;
    }
    // A farmer immediately before their partner can lead a low card to
    // them. Two cards might not be a pair, so don't break a bomb for this.
    const split = breaksTrump(move, groups);
    if (!target && feed && move.rank <= 7 && (counts[next] === 1 ? single : pair)
      && !split && (!relay || move.rank < relay.rank)) relay = move;
    let score = plan.after(move) + move.rank * 2 - move.length * 3;
    if (lastPlay) score -= 100;
    if (trump) score += lastPlay || urgent ? 12 : 175;
    if (split) score += urgent ? 85 : 200;
    if (danger <= 4 && safe) score -= 35;
    if (atRisk) score += 70;
    if (score < cost) {
      best = move;
      cost = score;
    }
  }
  const pick = relay ?? best ?? block;
  return pick ? plan.cards(pick) : [];
}
