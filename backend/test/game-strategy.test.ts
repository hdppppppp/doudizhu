import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { act, advance, newGame, view } from '../src/game';
import { beats, deck, identify, rankOf, sorted } from '../src/game/cards';
import { planHand } from '../src/game/plan';
import { chooseCall, chooseDouble, choosePlay } from '../src/game/strategy';
import { setFixture } from './fixture';

const symbols = '3456789TJQKA2xy';
function cards(ranks: string): string[] {
  const counts = Array<number>(15).fill(0);
  return [...ranks].map(r => {
    const n = symbols.indexOf(r);
    ok(n >= 0 && counts[n] < (n >= 13 ? 1 : 4));
    return deck[n === 14 ? 53 : n * 4 + counts[n]++];
  });
}
const ranks = (hand: string[]) => sorted(hand).reverse().map(c => symbols[rankOf(c)]).join('');

function play(hand: string, against = '', options: {
  seat?: number; leader?: number; counts?: number[]; played?: string; kitty?: string[];
} = {}) {
  const { seat = 0, leader = 2, counts = [12, 12, 12], played = '', kitty = [] } = options;
  const pile = cards(hand + played + against);
  const own = pile.splice(0, hand.length);
  const target = against ? identify(pile.slice(-against.length)) : null;
  if (against) ok(target);
  const table = {
    seat, landlord: 0, counts: counts.map((n, i) => i === seat ? own.length : n),
    target: target && { ...target, seat: leader }, played: pile, kitty,
  };
  const before = structuredClone({ own, table });
  const selection = choosePlay(own, table);
  deepStrictEqual({ own, table }, before);
  deepStrictEqual(choosePlay(own, table), selection);
  if (selection.length) {
    const reply = identify(selection, target);
    ok(reply && (!target || beats(reply, target)) && selection.every(card => own.includes(card)));
  } else ok(target);
  return ranks(selection);
}

test('rank planner covers all legal small-hand subsets, including alternative wings', () => {
  for (const sample of ['345678899TT', '33344455667', '77778899xy', '33334444556', '444555666777']) {
    const hand = cards(sample);
    const plan = planHand(hand);
    const generated = new Set<string>();
    for (const move of plan.moves) {
      const choice = plan.cards(move);
      const result = identify(choice, move);
      ok(result && result.type === move.type && result.rank >= move.rank && choice.length === move.length);
      ok(Number.isFinite(plan.after(move)));
      generated.add(ranks(choice));
    }
    const expected = new Set<string>();
    for (let mask = 1; mask < 1 << hand.length; mask++) {
      const subset = hand.filter((_, i) => mask & (1 << i));
      if (identify(subset)) expected.add(ranks(subset));
    }
    deepStrictEqual(generated, expected);
  }
});

test('dense twenty-card hands keep a legal deterministic path when planning work is capped', () => {
  for (const hand of ['33334444555566667777', '333444555666777888xy', '3334445556789TJQKAxy']) {
    equal(hand.length, 20);
    ok(Number.isFinite(planHand(cards(hand)).cost()));
    ok(play(hand));
    play(hand, '9TJQK');
  }
});

test('fast reply check admits every family of counterplay when blocking is urgent', () => {
  for (const [target, hand] of [
    ['4', '68'], ['33', '557'], ['333', '5557'], ['3334', '55568'], ['33344', '555667'],
    ['34567', 'TJQKA2'], ['334455', 'QQKKAA2'], ['333444', 'KKKAAA2'],
    ['33344455', 'KKKAAA223'], ['3334445566', 'KKKAAA8899T'],
    ['333344', '777789J'], ['33334455', '77778899J'], ['3333', '44445'], ['2222', 'xy4'],
  ]) ok(play(hand, target, { counts: [0, 1, 5] }), hand + ' vs ' + target);
  equal(play('3333A', 'xy'), '');
});

test('look ahead through attachments, preserve a straight, and take a guaranteed two-play win', () => {
  equal(play('3334445566789'), '33344456'); // leaves 56789
  equal(play('345678899TT'), '34567'); // leaves 8899TT
  equal(play('34567', '4'), '');
  equal(play('34567xy', '22'), 'xy');
  equal(play('34567y', '3', { played: '369TJQK' }), 'y');
  equal(play('33335678', '2'), '');
  equal(play('33335678', '2', { counts: [8, 6, 1] }), '3333');
});

test('farmers relay low cards, yield to a partner, and cover only a live landlord threat', () => {
  equal(play('33A', '', { seat: 1, counts: [10, 3, 1] }), '3');
  equal(play('4489K', '', { seat: 1, counts: [10, 5, 2] }), '44');
  equal(play('5566789T', '5', { seat: 2, leader: 1, counts: [1, 4, 8] }), 'T');
  equal(play('TTJQQKKAA2', '44', { seat: 2, leader: 1, counts: [2, 4, 10] }), 'AA');
  equal(play('5566789T', '5', { seat: 2, leader: 1, counts: [7, 1, 8] }), '');
  equal(play('79A', '5', { seat: 1, leader: 2, counts: [1, 3, 1] }), ''); // landlord passed
  equal(play('99', '55', { seat: 1, leader: 2 }), '99'); // can win now
});

test('landlord avoids feeding a last card and blocks a last pair even by splitting a run', () => {
  equal(play('33A', '', { counts: [3, 1, 6] }), '33');
  equal(play('5566789T', '4', { counts: [8, 1, 6] }), 'T');
  equal(play('55667788Q', '44', { counts: [9, 2, 6] }), '88');
  equal(play('357A', '', { counts: [4, 1, 6] }), 'A');
});

test('public played cards and the exact remaining kitty change which ranks are safe', () => {
  const cover = { seat: 2, leader: 1, counts: [1, 6, 5] };
  equal(play('457A2', '3', cover), '2');
  equal(play('457A2', '3', { ...cover, played: 'xy222' }), 'A');
  // 7S was played, 7H is still in the landlord's hand.
  const revealed = { ...cover, played: '78', kitty: ['7S', '8S', '7H'] };
  equal(play('69A2x', '9', revealed), '');
  equal(play('69A2x', '4', revealed), '9');
});

test('auction and staking use structure, the decision stage and the public kitty', () => {
  const loose = cards('334557799JJKKAA2x');
  const connected = cards('33445566778899TJ2');
  const strong = cards('333344445566AA2xy');
  for (const h of [loose, connected, strong]) equal(h.length, 17);
  equal(chooseCall(loose, false, false), 0);
  equal(chooseCall(connected, false, false), 1);
  equal(chooseCall(connected, true, false), 0);
  equal(chooseCall(strong, true, true), 1);
  equal(chooseDouble(loose, false, cards('TQK'), 0), 1);
  equal(chooseDouble(strong, false, cards('TQK'), 2), 4);
  const medium = cards('3344556789TJKQA22');
  equal(chooseDouble(medium, false, cards('468'), 0), 2);
  equal(chooseDouble(medium, false, cards('2xy'), 2), 1);
});

test('switching unseen cards cannot change a bot decision in any phase, including after restore', () => {
  for (const phase of ['bid', 'double', 'play']) {
    const game = newGame([false, false, false], 0);
    setFixture(game, 81);
    if (phase !== 'bid') {
      for (const bid of [1, 0, 0]) act(game, game.turn, 'bid', { bid }, 1);
      for (const seat of phase === 'double' ? [0, 2] : [0, 1, 2]) act(game, seat, 'double', { factor: 1 }, 2);
      if (phase === 'play') act(game, 0, 'play', { cards: [game.hands[0].at(-1)!] }, 3);
    }
    const seat = phase === 'bid' ? 0 : 1;
    game.computers[seat] = true;
    const other: typeof game = JSON.parse(JSON.stringify(game));
    const a = other.hands[(seat + 1) % 3];
    const b = other.hands[(seat + 2) % 3];
    const i = b.findIndex(card => !game.kitty.includes(card));
    [a[0], b[i]] = [b[i], a[0]];
    if (phase === 'bid') [other.kitty[0], a[1]] = [a[1], other.kitty[0]];
    deepStrictEqual(view(game, seat, 5), view(other, seat, 5));
    advance(game, game.deadline);
    advance(other, other.deadline);
    equal(game.events.at(-1)?.seat, seat);
    deepStrictEqual(game.events, other.events);
    deepStrictEqual(view(game, seat, 6), view(other, seat, 6));
  }
});
