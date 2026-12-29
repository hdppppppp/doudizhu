import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Share bids, deadlines, legal moves, robot strategy and scoring with NestJS.
// The Android bundle only replaces the Node random source for offline games.
export function localRules() {
  const source = name => readFileSync(new URL('../backend/src/game/' + name + '.ts', import.meta.url), 'utf8');
  const rules = source('index')
    .replace("from 'node:crypto';", "from './LocalRandom';")
    .replace('game.events.at(-1)', 'game.events[game.events.length - 1]');
  assert.match(rules, /from '\.\/LocalRandom'/);
  const modules = {
    cards: source('cards'), bot: source('bot'), plan: source('plan'), strategy: source('strategy'), props: source('props'), rules,
  };
  for (const code of Object.values(modules)) assert.doesNotMatch(code, /from ['"]node:/);
  return modules;
}

export function installRules(assets) {
  for (const [name, code] of Object.entries(localRules())) {
    writeFileSync(join(assets, name + '.ts'), code);
  }
}
