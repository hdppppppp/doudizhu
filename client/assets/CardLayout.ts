// Each mark is [center x, center y, width, height] in local card coordinates.
// The first two numbers use Cocos's center origin, positive y pointing up.
export type Mark = readonly [number, number, number, number];
export type Face = { rank: Mark, suit: Mark, corner?: Mark, joker: Mark, portrait: Mark };

// Keep the corner index inside one exposed strip, even with 20 cards.
// The next sheet naturally covers the lower-right pip until it moves away.
export const handFace: Face = {
    rank: [-43, 61, 51, 51], suit: [-43, 14, 39, 39], corner: [33, -55, 81, 81],
    joker: [-47, 5, 30, 162], portrait: [0, 0, 138, 186],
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
export const kitty = { x: 640, y: 44, practiceY: 119, width: 46, height: 60, spacing: 40, panelWidth: 164, panelHeight: 72 };
export const kittyX = (i: number) => 640 + (i - 1) * kitty.spacing;

// Reserve the middle of the table for the three landlord cards.
// One-character king labels keep all 15 recorder columns legible at 960 × 540.
export const recorder = {
    x: 336, y: 44, width: 384, height: 64,
    buttonX: 72, buttonWidth: 112, firstX: 160, step: 25, rankY: 28, countY: 56,
};

export const remainingTray = { centers: [410, 870], y: 254, width: 384, height: 178 };
export function remainingPositions(count: number, side: number) {
    return Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / 10), columns = Math.min(10, count - row * 10);
        return { x: remainingTray.centers[side] + (i % 10 - (columns - 1) / 2) * 34, y: 224 + row * 70 };
    });
}

// Two compact rows leave the centre trick and action buttons visible during play.
export const revealedTray = { centers: [410, 870], y: 179, width: 384, height: 110, titleY: 138, scale: .66 };
export function revealedPositions(count: number, side: number) {
    return Array.from({ length: count }, (_, i) => {
        const row = Math.floor(i / 10), columns = Math.min(10, count - row * 10);
        return { x: revealedTray.centers[side] + (i % 10 - (columns - 1) / 2) * 34, y: 171 + row * 41 };
    });
}
