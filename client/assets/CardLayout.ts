// Each mark is [center x, center y, width, height] in local card coordinates.
// The first two numbers use Cocos's center origin, positive y pointing up.
export type Mark = readonly [number, number, number, number];
export type Face = { rank: Mark, suit: Mark, corner?: Mark, joker: Mark, portrait: Mark };

// Keep the corner index inside one exposed strip, even with 20 cards.
// The next sheet naturally covers the lower-right pip until it moves away.
export const handFace: Face = {
    rank: [-39, 55, 46, 46], suit: [-39, 13, 35, 35], corner: [30, -50, 73, 73],
    joker: [-43, 5, 27, 146], portrait: [0, 0, 125, 168],
};
export const trickFace: Face = {
    rank: [-16, 26, 34, 34], suit: [-16, -4, 25, 25], corner: [16, -27, 34, 34],
    joker: [-22, 2, 15, 80], portrait: [0, 0, 67, 90],
};
export const kittyFace: Face = {
    rank: [-5, 12, 29, 29], suit: [-5, -14, 25, 25],
    joker: [-13, 1, 9, 49], portrait: [0, 0, 44, 58],
};
export const trickWidth = 70, trickHeight = 94;
export const kitty = { y: 119, width: 46, height: 60, spacing: 36, panelWidth: 336, panelHeight: 72 };
export const kittyX = (i: number) => 640 + (i - 1) * kitty.spacing;

export const remainingTray = { centers: [410, 870], y: 254, width: 384, height: 178 };
export function remainingPositions(count: number, side: number) {
    return Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / 10), columns = Math.min(10, count - row * 10);
        return { x: remainingTray.centers[side] + (i % 10 - (columns - 1) / 2) * 34, y: 224 + row * 70 };
    });
}
