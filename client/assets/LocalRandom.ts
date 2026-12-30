// Offline history survives app restarts, so hand IDs must outlive a Cocos session.
// The counter also separates games started within the same millisecond.
const session = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
let sequence = 0;
export function randomUUID() { return 'classic-' + session + '-' + ++sequence; }
export function randomInt(limit: number) { return Math.floor(Math.random() * limit); }
