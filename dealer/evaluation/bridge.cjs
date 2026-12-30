// Evaluation-only adapter. The application backend is never patched or started.
const { createInterface } = require('node:readline');
const path = require('node:path');
const root = process.env.RULES_PATH || '/opt/rules';
const { newGame, act } = require(path.join(root, 'index.js'));
const { chooseCall, chooseDouble, choosePlay } = require(path.join(root, 'strategy.js'));
const { chooseBid, suggest } = require(path.join(root, 'bot.js'));
const { deck, rankOf, sorted } = require(path.join(root, 'cards.js'));
const rankValue = rank => rank < 12 ? rank + 3 : [17, 20, 30][rank - 12];
const value = card => rankValue(rankOf(card));
let game, deals, humanProxy;

function installDeal(deal) {
  const groups = new Map();
  for (const card of deck) {
    const rank = value(card);
    if (!groups.has(rank)) groups.set(rank, []);
    groups.get(rank).push(card);
  }
  const physical = cards => cards.map(rank => {
    const card = groups.get(rank)?.pop();
    if (!card) throw new Error('INVALID_DECK');
    return card;
  });
  game.hands = deal.hands.map(h => sorted(physical(h)));
  game.kitty = physical(deal.bottom);
  if ([...groups.values()].some(g => g.length)) throw new Error('INVALID_DECK');
  game.turn = deal.openingSeat;
}
function snapshot(setup = false) {
  return { turn: game.turn, phase: game.phase, done: game.phase === 'settled', winner: game.winner,
    landlord: game.landlord, dealRound: game.deal, initialUnused: game.deal !== 1,
    counts: game.hands.map(h => h.length), scores: game.scores, spring: game.spring, bombs: game.bombs,
    ...(setup ? { publicEvents: game.events.map(e => ({ seat: e.seat, action: e.action, bid: e.bid, rob: e.rob, factor: e.factor, deal: e.deal })),
      playDeal: game.landlord === null ? null : deals[game.deal - 1] } : {}) };
}
function bidChoice(s) {
  if (s === 0 && humanProxy === 'basic') return Number(chooseBid(game.hands[s], 0) > 0);
  if (s === 0 && humanProxy === 'holdout-cautious') return Number(chooseBid(game.hands[s], 0) >= 2);
  return chooseCall(game.hands[s], game.highBid > 0, !!game.finalRob);
}
function command(input) {
  if (input.command === 'reset') {
    deals = input.deals; humanProxy = input.proxy;
    if (!Array.isArray(deals) || deals.length !== 3) throw new Error('INVALID_DEALS');
    game = newGame([false, false, false], 0);
    installDeal(deals[0]);
    return snapshot(true);
  }
  if (input.command === 'auction') {
    let index = 0;
    while (game.phase === 'bid') {
      if (index >= 12) throw new Error('AUCTION_LIMIT');
      const before = game.deal, s = game.turn;
      const bid = input.script ? input.script[index] : bidChoice(s);
      if (bid !== 0 && bid !== 1) throw new Error('INVALID_AUCTION_SCRIPT');
      act(game, s, 'bid', { bid }, game.deadline - 1); index++;
      // Supply the same independently generated redraws to every paired scenario.
      if (game.deal !== before) installDeal(deals[game.deal - 1]);
    }
    for (const s of [0, 1, 2]) {
      const robs = game.events.filter(e => e.deal === game.deal && e.rob && e.bid).length;
      const factor = chooseDouble(game.hands[s], s === game.landlord, game.kitty, robs);
      act(game, s, 'double', { factor }, game.doubling.due[s] - 1);
    }
    return snapshot(true);
  }
  if (input.command === 'choose') {
    const s = game.turn;
    const partnerLed = s !== game.landlord && game.target && game.target.seat !== game.landlord;
    const cards = input.policy === 'basic'
      ? suggest(game.hands[s], game.target, !!partnerLed,
        game.hands.some((hand, seat) => seat !== s && hand.length === 1 && (s === game.landlord || seat === game.landlord)))
      : choosePlay(game.hands[s], { seat: s, landlord: game.landlord,
        counts: game.hands.map(h => h.length), target: game.target, kitty: game.kitty,
        played: game.events.filter(e => e.deal === game.deal).flatMap(e => e.cards ?? []) });
    return { action: cards.map(value) };
  }
  if (input.command === 'commit') {
    if (input.seat !== game.turn) throw new Error('WRONG_SEAT');
    const available = [...game.hands[game.turn]];
    const cards = input.action.map(rank => {
      const index = available.findIndex(card => value(card) === rank);
      if (index < 0) throw new Error('NOT_OWNED');
      return available.splice(index, 1)[0];
    });
    act(game, game.turn, cards.length ? 'play' : 'pass', { cards }, game.deadline - 1);
    return snapshot();
  }
  throw new Error('UNKNOWN_COMMAND');
}
createInterface({ input: process.stdin, crlfDelay: Infinity }).on('line', line => {
  try { process.stdout.write(JSON.stringify({ ok: true, ...command(JSON.parse(line)) }) + '\n'); }
  catch (error) { process.stdout.write(JSON.stringify({ ok: false, error: error.code || 'BRIDGE_COMMAND_FAILED' }) + '\n'); }
});
