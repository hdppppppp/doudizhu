import { deck, rankOf } from './cards';

export type PropId = 'recorder' | 'superDouble';
export type PropInventory = Record<PropId, number>;
export type SeatProps = PropInventory & { recorderActive: boolean; recorderSource?: 'day' | 'round' | 'none' };

// Recorder ownership is resolved at game start by the account inventory.
// Super doubling retains its per-game trial.
export function newProps(): SeatProps {
  return { recorder: 0, superDouble: 1, recorderActive: false };
}

export const recorderRanks = ['大', '小', '2', 'A', 'K', 'Q', 'J', '10', '9', '8', '7', '6', '5', '4', '3'];

// Use only this player's hand and public plays from the current deal. The
// unknown kitty stays in the count during bidding; exposed kitty cards are
// still counted until held by us or played. Physical IDs prevent double debit.
export function unseenCounts(hand: readonly string[], deal: number,
  events: readonly { deal: number; action: string; cards?: readonly string[] }[]): number[] {
  const seen = new Set(hand);
  for (const event of events) {
    if (event.deal === deal && event.action === 'play') {
      for (const card of event.cards ?? []) seen.add(card);
    }
  }
  const counts = Array<number>(15).fill(0);
  for (const card of deck) if (!seen.has(card)) counts[14 - rankOf(card)]++;
  return counts;
}
