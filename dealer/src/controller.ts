import { CONTROLLER_VERSION, PROFILES, type DifficultyState, type Observation, type Profile } from './types.ts';

export function newDifficulty(profile: Profile = 'standard'): DifficultyState {
  return { version: CONTROLLER_VERSION, challenge: 0.5, profile, cooldown: 0, boundaryGames: 0, history: [] };
}
export function observe(previous: DifficultyState, result: Observation, automatic = true, automaticProfiles = false): DifficultyState {
  const state = structuredClone(previous);
  state.history.push(result);
  state.history = state.history.slice(-40);
  if (state.cooldown > 0) { state.cooldown--; return state; }
  if (!automatic || state.history.length < 12) return state;
  const roles = ['landlord', 'farmer'] as const;
  if (roles.some(role => state.history.filter(g => g.role === role).length < 4)) return state;
  const rates = roles.map(role => {
    let wins = 5, total = 10;
    state.history.forEach((game, index) => {
      if (game.role !== role) return;
      const weight = 0.97 ** (state.history.length - index - 1);
      total += weight;
      if (game.win) wins += weight;
    });
    return wins / total;
  });
  const rate = (rates[0] + rates[1]) / 2;
  const step = rate > 0.6 ? 0.05 : rate < 0.45 ? -0.05 : 0;
  const next = Math.round(Math.max(0, Math.min(1, state.challenge + step)) * 100) / 100;
  if (next !== state.challenge) {
    state.challenge = next;
    state.cooldown = 6;
    state.boundaryGames = 0;
  } else if (step) {
    state.boundaryGames = Math.min(12, state.boundaryGames + 1);
    if (automaticProfiles && state.boundaryGames >= 12) {
      const index = PROFILES.indexOf(state.profile) + (step > 0 ? 1 : -1);
      if (index >= 0 && index < PROFILES.length) {
        return { ...newDifficulty(PROFILES[index]), challenge: state.challenge };
      }
    }
  }
  else state.boundaryGames = 0;
  return state;
}
