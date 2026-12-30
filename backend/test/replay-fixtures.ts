import { writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { act, advance, newGame, takeOver, type GameState } from '../src/game';

// Download-format fixtures for the Android JVM check. Expectations come from
// the live engine after each decision, independently of the playback reducer.
const examples = [];
for (let sample = 0; sample < 13; sample++) {
  const game = newGame(sample === 0 ? [false, false, false] : [true, true, true], 0);
  const frames: unknown[] = [];
  function snapshot(game: GameState) {
    frames.push({ index: game.replay!.steps.length, hands: game.hands.map(hand => [...hand]),
      deal: game.deal, landlord: game.landlord, phase: game.phase, multiplier: game.multiplier });
  }
  snapshot(game);
  if (sample === 0) {
    game.props![0].recorder = 1; // Include a legacy manual-use replay.
    act(game, 0, 'use-prop', { prop: 'recorder' }, 1);
    snapshot(game);
    while (game.phase === 'bid') {
      act(game, game.turn, 'bid', { bid: 0 }, 2);
      snapshot(game);
    }
    for (let seat = 0; seat < 3; seat++) { takeOver(game, seat, 3); snapshot(game); }
  }
  while (game.phase !== 'settled') { advance(game, game.deadline); snapshot(game); }
  examples.push({ replay: game.replay, frames });
}
const body = JSON.stringify({ records: [{ title: '中文 · ♠♥大小王', value: 123 }], next: null });
writeFileSync(process.argv[2], JSON.stringify({ examples, cache: {
  body, tag: '"' + createHash('sha256').update(body).digest('hex') + '"',
} }));
