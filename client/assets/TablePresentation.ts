import type { TableView } from './Live';

export const actionY = 416;

export function amount(value: number, signed = false): string {
    const digits = Math.abs(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (value < 0 ? '−' : signed && value > 0 ? '+' : '') + digits;
}

export function settlementRows(table: TableView) {
    const { game: g, economy, mySeat } = table;
    return [mySeat, (mySeat + 2) % 3, (mySeat + 1) % 3].map(seat => {
        const role = seat === g.landlord ? 2 : 1;
        const multiplier = (economy?.effectiveMultiplier ?? g.multiplier) * role;
        const delta = economy ? seat === mySeat && economy.settlement ? economy.settlement.delta :
            Math.sign(g.scores[seat]) * economy.baseCoins * multiplier : g.scores[seat];
        return { seat, landlord: seat === g.landlord, base: economy?.baseCoins ?? g.highBid, multiplier, delta };
    });
}
