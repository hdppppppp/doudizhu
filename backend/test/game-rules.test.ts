import { deepStrictEqual, equal, ok } from 'node:assert/strict';
import { test } from 'node:test';
import { beats, identify, type Pattern } from '../src/game/cards';
import { suggest } from '../src/game/bot';

// T = 10, x/y = small/big joker. Repeated ranks use different suits.
function cards(ranks: string): string[] {
  return [...ranks].map((rank, i) => {
    if (rank === 'x') return '小B';
    if (rank === 'y') return '大R';
    const suit = 'SHCD'[ranks.slice(0, i).split(rank).length - 1];
    return (rank === 'T' ? '10' : rank) + suit;
  });
}

function pattern(ranks: string): Pattern {
  const result = identify(cards(ranks));
  ok(result, ranks);
  return result;
}

test('R02/R04 all patterns including paired single wings and distinct pair wings', () => {
  for (const [ranks, type] of Object.entries({
    '3': 'single', 'x': 'single', '22': 'pair', 'QQQ': 'triple',
    '4442': 'tripleSingle', '77788': 'triplePair', '34567': 'straight',
    'TJQKA': 'straight', '334455': 'pairs', 'KKKAAA': 'plane',
    '33344455': 'planeSingles', '3334445x': 'planeSingles',
    '3334445566': 'planePairs', '888899': 'fourSingles',
    '88889x': 'fourSingles', '22223344': 'fourPairs',
    '3333': 'bomb', 'xy': 'rocket',
  })) {
    equal(pattern(ranks).type, type, ranks);
    deepStrictEqual(identify(cards(ranks).reverse()), pattern(ranks));
  }
  for (const ranks of ['', '3456', 'JQKA2', 'QKA2x', 'KKAA22', 'AAA222', '33344435',
    '333444xy', '3334445555', '8888xy', '88889999', '3344', '33333']) {
    equal(identify(cards(ranks)), null, ranks);
  }
  for (const invalid of [['3H', '3H'], ['小R'], ['2D', '大B'], ['1H'], ['3S ']]) {
    equal(identify(invalid), null);
  }
});

test('R03 compare the main rank, matching length and type, then bombs and rocket', () => {
  const straight = pattern('34567');
  equal(beats(pattern('45678'), straight), true);
  equal(beats(pattern('456789'), straight), false);
  equal(beats(pattern('44455'), straight), false);
  equal(beats(pattern('3333'), straight), true);
  equal(beats(pattern('3333'), pattern('4444')), false);
  equal(beats(pattern('xy'), pattern('2222')), true);
  equal(beats(pattern('xy'), pattern('xy')), false);
  equal(beats(pattern('4443'), pattern('333y')), true);
  equal(beats(pattern('222233'), pattern('4444')), false);
  equal(beats(pattern('33344422'), pattern('44455567')), false);
  equal(beats(pattern('y'), pattern('x')), true);
  equal(beats(pattern('2'), pattern('2')), false);
});

test('prefer the previous pattern for ambiguous airplanes', () => {
  const ranks = '444555666777';
  equal(pattern(ranks).type, 'plane');
  const target = pattern('333444555889');
  const follow = identify(cards(ranks), target);
  ok(follow);
  equal(follow.type, 'planeSingles');
  equal(beats(follow, target), true);
});

test('hints match a small-hand subset oracle, including all attachment types', () => {
  const targets = ['3', '55', '555', '7777', '3334', '33344', '34567', '334455',
    '333444', '33344455', '3334445566', '333344', '33334455', 'xy'];
  for (const ranks of ['44556678', '456789TJQ', '4445556677', '888899TTxy', '6666xy', '444555xy', '2y']) {
    const hand = cards(ranks);
    const subsets = Array.from({ length: 1 << hand.length }, (_, mask) =>
      hand.filter((_, i) => mask & (1 << i)));
    for (const name of targets) {
      const target = pattern(name);
      const exists = subsets.some(subset => {
        const candidate = identify(subset, target);
        return candidate && beats(candidate, target);
      });
      const hint = suggest(hand, target);
      const result = identify(hint, target);
      equal(hint.length > 0, exists, ranks + ' vs ' + name);
      if (exists) ok(result && beats(result, target) && hint.every(c => hand.includes(c)));
    }
  }
});
