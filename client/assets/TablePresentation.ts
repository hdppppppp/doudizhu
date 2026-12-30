import type { TableView } from './Live';

export const actionY = 416;

export function amount(value: number, signed = false): string {
    const digits = Math.abs(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (value < 0 ? '−' : signed && value > 0 ? '+' : '') + digits;
}

export function belowEntryMinimum(table: TableView) {
    const minimum = table.economy?.entryMinimum;
    const balance = table.wallet?.balance ?? table.economy?.settlement?.balanceAfter;
    return minimum !== undefined && balance !== undefined && balance < minimum;
}

export function settlementRow(table: TableView, seat: number) {
    const { game: g, economy, mySeat } = table;
    const landlord = seat === g.landlord;
    const opening = economy?.openingBalances?.[seat];
    const result = economy?.settlement;
    // A v2 landlord settles two separate amounts, never an extra multiplier.
    const multiplier = economy?.economyVersion === 2 ? g.multiplier :
        (economy?.effectiveMultiplier ?? g.multiplier) * (landlord ? 2 : 1);
    const delta = !economy ? g.scores[seat] : seat === mySeat && result ? result.delta :
        result?.deltas?.[seat] ?? (economy.economyVersion === 2 ? 0 : Math.sign(g.scores[seat]) * economy.baseCoins * multiplier);
    const capped = opening !== undefined ? delta === opening :
        economy?.multiplierCap !== undefined && g.multiplier >= economy.multiplierCap;
    const bankrupt = opening !== undefined && delta === -opening;
    return { seat, landlord, base: economy?.baseCoins ?? g.highBid, opening, multiplier, delta, capped, bankrupt };
}

export function settlementRows(table: TableView) {
    const mine = table.mySeat;
    return [mine, (mine + 2) % 3, (mine + 1) % 3].map(seat => settlementRow(table, seat));
}
