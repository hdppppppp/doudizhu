// Used only by the offline build of the rules. A hand ID must be unique
// within this Cocos session so the renderer can distinguish a new deal.
let sequence = 0;
export function randomUUID() { return 'classic-' + ++sequence; }
export function randomInt(limit: number) { return Math.floor(Math.random() * limit); }
