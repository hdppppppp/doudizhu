import { beats, identify, rankOf } from './cards';

// Only call on release of a fresh, one-way drag on the player's turn. These
// are hand indices, not ranks: keep the exact cards the player touched first.
export function smartSwipe(hand: readonly string[], selected: ReadonlySet<number>,
                           target: readonly string[] | null, direction: number): Set<number> {
    const original = new Set(selected);
    if (!target || (direction !== 1 && direction !== -1) ||
        Math.abs(selected.size - target.length) !== 1) return original;
    const lead = identify(target);
    if (!lead || (lead.type !== 'straight' && lead.type !== 'pairs')) return original;

    const indices = Array.from(selected);
    const low = Math.min(...indices), high = Math.max(...indices);
    if (low < 0 || high >= hand.length || high - low + 1 !== selected.size ||
        !indices.every(Number.isInteger)) return original;
    const ranks = hand.map(rankOf);
    const counts = Array<number>(15).fill(0);
    for (const rank of ranks) {
        if (rank < 0) return original;
        counts[rank]++;
    }
    // Never turn a partial selection of a bomb into a suggested run.
    for (const i of indices) if (counts[ranks[i]] >= 4) return original;

    const start = direction === 1 ? low : high;
    const end = direction === 1 ? high : low;
    const result = new Set(selected);
    if (selected.size < lead.length) {
        // Continue from the fingertip. For a straight, skip extra copies of
        // the final rank. For consecutive pairs, the next card must match it.
        let next = end + direction;
        if (lead.type === 'straight') {
            while (next >= 0 && next < hand.length && ranks[next] === ranks[end]) next += direction;
        } else if (ranks[next] !== ranks[end]) return original;
        if (next < 0 || next >= hand.length || counts[ranks[next]] >= 4) return original;
        result.add(next);
    } else {
        // Only trim a surplus copy, never guess which end of a longer run
        // to drop. Drag order matters even when the Set is in index order.
        const width = lead.type === 'straight' ? 1 : 2;
        const seen = Array<number>(15).fill(0);
        for (let i = start; i !== end + direction; i += direction) {
            if (++seen[ranks[i]] > width) {
                result.delete(i);
                break;
            }
        }
        if (result.size === selected.size) return original;
    }
    const reply = identify(Array.from(result, i => hand[i]), lead);
    return reply?.type === lead.type && beats(reply, lead) ? result : original;
}
