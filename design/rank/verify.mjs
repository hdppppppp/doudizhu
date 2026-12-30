// node design/rank/verify.mjs 直接使用离线页的纯函数，不加载游戏或网络资源。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const html = readFileSync(new URL('index.html', import.meta.url), 'utf8');
const source = html.split('<script id="logic">')[1].split('</script>')[0];
const { DEFAULTS: rules, NAMES, validRules, rank, settle, progress, calculateRun,
  HANDS, deal, moves, solve, play, sameTeam } = runInNewContext(source +
  '\n;({DEFAULTS,NAMES,validRules,rank,settle,progress,calculateRun,HANDS,deal,moves,solve,play,sameTeam})');

assert.equal(JSON.stringify(rules), '{"win":20,"loss":15,"gates":[0,100,300,600,1000]}');
assert.ok(validRules(rules, 0));
for (const key of ['win', 'loss']) {
  for (const n of [-1, 0, 1.5, NaN, 1000]) assert.ok(!validRules({ ...rules, [key]: n }, 0));
}
for (const gates of [[0,0,2,3,4], [1,2,3,4,5], [0,2,1,4,5], [0,2,4]]) {
  assert.ok(!validRules({ ...rules, gates }, 0));
}
for (const [i, gate] of rules.gates.entries()) {
  assert.equal(rank(gate, rules), i);
  assert.equal(rank(gate+1, rules), i);
  if (i) {
    assert.equal(rank(gate-1, rules), i-1);
    assert.equal(settle(gate-20, true, rules).to, i);
    assert.equal(settle(gate-1, true, rules).score, gate+19);
    assert.equal(settle(gate, false, rules).to, i-1);
    assert.equal(settle(gate+15, false, rules).to, i);
    assert.equal(progress(gate-1, rules).left, 1);
  }
  assert.equal(progress(gate, rules).fraction, i===NAMES.length-1 ? 1 : 0);
}
assert.equal(settle(0, false, rules).delta, 0);
assert.equal(settle(5, false, rules).delta, -5);
assert.equal(settle(1000, true, rules).score, 1020);
assert.equal(progress(1020, rules).left, 0);
const games = [true,false].map(won => ({won, source:'模拟'}));
const actual = calculateRun(280, games, rules);
assert.equal(actual.best, 300);
assert.equal(actual.score, 285);
assert.equal(actual.tier, 1);
assert.equal(actual.wins, 1);
assert.equal(actual.losses, 1);
assert.equal(calculateRun(280, games.slice(0,1), rules).score, 300);
assert.equal(calculateRun(280, games, {...rules, loss:20}).score, 280);
const narrow = {win:50, loss:50, gates:[0,5,10,15,20]};
assert.equal(settle(0, true, narrow).to, 4);
assert.equal(settle(50, false, narrow).to, 0);
for (const puzzle of HANDS) {
  const state = deal(puzzle);
  const result = moves(state).map(move => sameTeam(solve(play(state,move)).winner,0,puzzle.landlord));
  assert.ok(result.includes(true) && result.includes(false), '每道残局都应存在能赢和会输的首手');
}
assert.ok(sameTeam(0,2,1));
assert.ok(!sameTeam(0,1,1));
console.log('通过门槛、升降段、零分、最高段、改分重算、跨段与残局校验。');

// 以目标分为吸收态，逐局传播概率，得到首次到达分数线的中位局数。
// 假定每局胜率相同且互相独立，最多展开 1000 局。保留实际零分下限。
function median(target, probability) {
  const transitions = Array.from({ length: target }, (_, score) =>
    [settle(score, true, rules).score, settle(score, false, rules).score]);
  let mass = new Float64Array(target);
  mass[0] = 1;
  let reached = 0;
  for (let game=1; game<=1000; game++) {
    const next = new Float64Array(target);
    for (let score=0; score<target; score++) {
      if (!mass[score]) continue;
      const [win, loss] = transitions[score];
      if (win >= target) reached += mass[score] * probability;
      else next[win] += mass[score] * probability;
      next[loss] += mass[score] * (1-probability);
    }
    if (reached >= 0.5) return game;
    mass = next;
  }
  return '>1000';
}
console.log('胜率假设 / 首次达到各分数线的中位局数', rules.gates.slice(1).join(' / '));
for (const p of [0.45, 0.50, 0.55, 0.60, 1]) {
  console.log(Math.round(100*p)+'%', rules.gates.slice(1).map(target => median(target,p)).join(' / '));
}
assert.equal(median(1000,1), 50);
