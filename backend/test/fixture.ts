import type { GameState } from '../src/game';
import { deck, sorted } from '../src/game/cards';

// Reproducible fixtures live in tests only. Replace the initial shuffle and
// opener, keeping the public game API and the live source of randomness separate.
export function setFixture(game: GameState, seed: number) {
  const shuffled = [...deck];
  let state = seed;
  for (let i = shuffled.length - 1; i > 0; i--) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const index = Math.floor(state / 2 ** 32 * (i + 1));
    [shuffled[i], shuffled[index]] = [shuffled[index], shuffled[i]];
  }
  game.hands = [0, 17, 34].map(start => sorted(shuffled.slice(start, start + 17)));
  game.kitty = shuffled.slice(51);
  game.turn = seed % 3;
}
