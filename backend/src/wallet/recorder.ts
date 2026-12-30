export const RECORDER_DAY = 86_400_000;
export type RecorderSource = 'day' | 'round' | 'none';

export function recorderSource(rounds: number, expiresAt: number, now: number): RecorderSource {
  return expiresAt > now ? 'day' : rounds > 0 ? 'round' : 'none';
}
