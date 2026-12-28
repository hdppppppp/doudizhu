import { act, advance, GameError, hint, newGame, view } from './rules';
import type { Action, Payload } from './rules';
import type { TableView } from './Live';

// Offline games use the same turn deadlines and public seat projection as
// friend rooms. Only foreground game time counts, so a phone call pauses play.
export class Classic {
    private state = newGame([false, true, true], 0);
    private elapsed = 0;

    get now() { return this.elapsed; }

    table(): TableView {
        const game = view(this.state, 0, this.elapsed);
        return {
            code: '', mySeat: 0,
            seats: this.state.computers.map(computer => ({ computer, username: null })),
            game: { ...game, hint: hint(this.state, 0) },
        };
    }

    tick(dt: number): TableView | null {
        if (this.state.phase === 'settled') return null;
        this.elapsed += dt * 1000;
        if (this.elapsed < this.state.deadline) return null;
        advance(this.state, this.elapsed);
        return this.table();
    }

    move(action: Action, payload: Payload): TableView | string {
        try {
            act(this.state, 0, action, payload, this.elapsed);
            return this.table();
        } catch (error) {
            if (error instanceof GameError) return error.code;
            throw error;
        }
    }
}
