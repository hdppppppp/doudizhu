import { HttpException } from '@nestjs/common';
import { type User } from '../auth/auth.guard';
import { act, advance, GameError, type GameState, hint, newGame, takeOver, view } from '../game';

export type Seat = { userId: string | null; username: string | null; ready: boolean };
export type Room = { id: string; code: string; seats: Seat[]; game: GameState | null };
export const human = (user: User): Seat => ({ userId: user.id, username: user.username, ready: true });
const computer = (): Seat => ({ userId: null, username: null, ready: true });
const canStart = (room: Room) => !room.game && room.seats.length === 3 && room.seats.every(s => s.ready);

export function fail(error: string, status = 409): never {
  throw new HttpException({ error }, status);
}

export function seatOf(room: Room, user: User) {
  return room.seats.findIndex(seat => seat.userId === user.id);
}

// Seat numbers are stable throughout a deal, including when a bot takes over.
// Only in the lobby can we promote another human to seat 0.
function resetLobby(room: Room) {
  room.game = null;
  const first = room.seats.findIndex(seat => seat.userId !== null);
  if (first === -1) {
    room.seats = [];
    return;
  }
  const seats = room.seats;
  [seats[0], seats[first]] = [seats[first], seats[0]];
  seats.forEach((seat, i) => { seat.ready = i === 0 || seat.userId === null; });
}

function leave(room: Room, seat: number, now: number) {
  if (room.game && room.game.phase !== 'settled') {
    room.seats[seat] = computer();
    if (room.seats.every(s => !s.userId)) {
      room.game = null;
      room.seats = [];
    } else {
      takeOver(room.game, seat, now);
    }
  } else {
    room.seats.splice(seat, 1);
    resetLobby(room);
  }
}

function play(room: Room, seat: number, action: 'bid' | 'play' | 'pass' | 'next', body: unknown, now: number) {
  const game = room.game;
  if (!game) fail('NO_GAME');
  const input = body as { gameId?: unknown; version?: unknown; bid?: number; cards?: string[] } | null;
  if (!input || input.gameId !== game.gameId || input.version !== game.version) fail('STALE_GAME');
  if (action === 'next') {
    if (game.phase !== 'settled') fail('GAME_IN_PROGRESS');
    return resetLobby(room);
  }
  try {
    act(game, seat, action, { bid: input.bid, cards: input.cards }, now);
  } catch (error) {
    if (error instanceof GameError) fail(error.code);
    throw error;
  }
}

export function change(room: Room, user: User, action: string, body: unknown, now: number) {
  const seat = seatOf(room, user);
  const seats = room.seats;
  if (action === 'join') {
    if (seat >= 0) return;
    if (room.game) fail('GAME_IN_PROGRESS');
    if (seats.length === 3) fail('ROOM_FULL');
    seats.push(human(user));
    return resetLobby(room);
  }
  if (seat < 0) fail('NOT_SEATED', 403);
  if (room.game) advance(room.game, now);
  if (action === 'leave') return leave(room, seat, now);
  if (action === 'bid' || action === 'pass' || action === 'play' || action === 'next') {
    return play(room, seat, action, body, now);
  }
  if (room.game) fail('GAME_IN_PROGRESS');
  if (action === 'ready' || action === 'unready') {
    if (seat !== 0) seats[seat].ready = action === 'ready';
    return;
  }
  if (seat !== 0) fail('OWNER_ONLY', 403);
  switch (action) {
    case 'add-bot':
      if (seats.length === 3) fail('ROOM_FULL');
      seats.push(computer());
      return resetLobby(room);
    case 'remove-bot': {
      const index = seats.map(s => s.userId).lastIndexOf(null);
      if (index < 0) fail('NO_BOT');
      seats.splice(index, 1);
      return resetLobby(room);
    }
    case 'start':
      if (!canStart(room)) fail('NOT_READY');
      room.game = newGame(seats.map(s => s.userId === null), now);
      return;
    default:
      fail('UNKNOWN_ACTION', 404);
  }
}

export function project(room: Room, user: User, now: number) {
  const mine = seatOf(room, user);
  const game = room.game;
  return {
    roomId: room.id,
    code: room.code,
    seats: room.seats.map((s, index) => ({
      index, computer: s.userId === null, username: s.username, ready: s.ready,
    })),
    mySeat: mine < 0 ? null : mine,
    canStart: canStart(room),
    game: !game ? null : mine < 0 ? { phase: game.phase } : {
      ...view(game, mine, now),
      hint: game.phase === 'play' && game.turn === mine ? hint(game, mine) : [],
    },
  };
}
