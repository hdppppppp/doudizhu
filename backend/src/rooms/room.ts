import { HttpException } from '@nestjs/common';
import { type User } from '../auth/auth.guard';
import { act, advance, type Action, GameError, type GameState, type GameView, hint, newGame, type Payload, takeOver, view } from '../game';
import { economyView, type Economy } from '../wallet/economy';

export type Seat = { userId: string | null; username: string | null; ready: boolean };
type Result = { mySeat: number; seats: ReturnType<typeof publicSeats>; game: GameView };
export type Room = {
  id: string;
  revision?: number;
  code: string;
  seats: Seat[];
  game: (GameState & { quick?: true; economy?: Economy; participants?: Pick<Seat, 'userId' | 'username'>[] }) | null;
  pending?: Record<string, Result> | null;
};
export const human = (user: User): Seat => ({ userId: user.id, username: user.username, ready: true });
const computer = (): Seat => ({ userId: null, username: null, ready: true });
// Private online games have no waiting phase. Store the mode with the deal
// so that a restart or a reconnect cannot turn it into a public friend room.
const quickDeal = (now: number, user: User) => ({
  ...newGame([false, true, true], now), quick: true as const,
  participants: [human(user), computer(), computer()].map(({ userId, username }) => ({ userId, username })),
});

export function newRoom(id: string, code: string, user: User, quick: boolean, now: number): Room {
  const seats = [human(user)];
  if (quick) seats.push(computer(), computer());
  return { id, code, seats, game: quick ? quickDeal(now, user) : null };
}

const canStart = (room: Room) =>
  !room.game && !room.pending && room.seats.length === 3 && room.seats.every(s => s.ready);

function publicSeats(seats: Seat[], pending?: Room['pending']) {
  return seats.map((s, index) => ({
    index, computer: s.userId === null, username: s.username, ready: s.ready,
    settling: !!(s.userId && pending?.[s.userId]),
  }));
}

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

function checkedMove(game: Pick<GameView, 'gameId' | 'version'>, body: unknown, earliest = game.version) {
  const input = body as (Payload & { gameId?: unknown; version?: unknown }) | null;
  if (!input || input.gameId !== game.gameId || typeof input.version !== 'number'
    || !Number.isInteger(input.version) || input.version < earliest || input.version > game.version) fail('STALE_GAME');
  return input;
}

// A participant can see the final move and exit before another device polls.
// Preserve each remaining human's own result with the original seat numbering
// before changing the lineup or transferring ownership in the lobby.
function rememberResults(room: Room, exiting: number, game: GameState, now: number) {
  const seats = publicSeats(room.seats);
  const pending: Record<string, Result> = {};
  room.seats.forEach(({ userId }, mySeat) => {
    if (userId && mySeat !== exiting) {
      pending[userId] = { mySeat, seats, game: view(game, mySeat, now) };
    }
  });
  room.pending = Object.keys(pending).length ? pending : null;
}

function clearResult(room: Room, userId: string) {
  const remaining = { ...room.pending };
  delete remaining[userId];
  room.pending = Object.keys(remaining).length ? remaining : null;
}

function play(room: Room, seat: number, action: Action, body: unknown, now: number) {
  const game = room.game;
  if (!game) fail('NO_GAME');
  // Three users may submit independently from the same double-phase snapshot.
  // act() still enforces one decision per seat. All other moves require exact versions.
  const input = checkedMove(game, body, action === 'double' ? game.doubling?.version : undefined);
  try {
    act(game, seat, action, input, now);
  } catch (error) {
    if (error instanceof GameError) fail(error.code);
    throw error;
  }
}

export function change(room: Room, user: User, action: string, body: unknown, now: number) {
  const seat = seatOf(room, user);
  if (room.game?.quick && seat < 0) fail('ROOM_NOT_FOUND', 404);
  const seats = room.seats;
  if (action === 'join' && seat < 0) {
    if (room.game) fail('GAME_IN_PROGRESS');
    if (seats.length === 3) fail('ROOM_FULL');
    seats.push(human(user));
    return resetLobby(room);
  }
  if (seat < 0) fail('NOT_SEATED', 403);
  if (room.game) advance(room.game, now);
  // A repeated join is a refresh of the existing seat, even after the deal starts.
  if (action === 'join') return;
  const pending = room.pending?.[user.id];
  if (action === 'leave') {
    if (pending) clearResult(room, user.id);
    if (room.game?.phase === 'settled') rememberResults(room, seat, room.game, now);
    return leave(room, seat, now);
  }
  if (action === 'next') {
    const game = pending?.game ?? room.game;
    if (!game) fail('NO_GAME');
    checkedMove(game, body);
    if (pending) return clearResult(room, user.id);
    if (room.game?.phase !== 'settled') fail('GAME_IN_PROGRESS');
    if (room.game.quick) {
      room.game = quickDeal(now, user);
      return;
    }
    rememberResults(room, seat, room.game, now);
    return resetLobby(room);
  }
  if (pending) fail('GAME_IN_PROGRESS');
  if (action === 'bid' || action === 'double' || action === 'pass' || action === 'play' || action === 'use-prop' || action === 'reveal') {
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
      room.game = { ...newGame(seats.map(s => s.userId === null), now),
        participants: seats.map(({ userId, username }) => ({ userId, username })) };
      return;
    default:
      fail('UNKNOWN_ACTION', 404);
  }
}

export function project(room: Room, user: User, now: number) {
  const mine = seatOf(room, user);
  const game = room.game;
  if (game?.quick && mine < 0) fail('ROOM_NOT_FOUND', 404);
  const pending = mine >= 0 && room.pending?.[user.id];
  if (pending) {
    return {
      roomId: room.id, revision: room.revision ?? 0, code: room.code, quick: false, seats: pending.seats, mySeat: pending.mySeat,
      economy: null,
      canStart: false, game: { ...pending.game, serverTime: now, hint: [] as string[] },
    };
  }
  return {
    roomId: room.id,
    revision: room.revision ?? 0,
    code: room.code,
    quick: !!game?.quick,
    economy: game ? economyView(game) : null,
    seats: publicSeats(room.seats, room.pending),
    mySeat: mine < 0 ? null : mine,
    canStart: canStart(room),
    game: !game ? null : mine < 0 ? { phase: game.phase } : {
      ...view(game, mine, now),
      hint: game.phase === 'play' && game.turn === mine ? hint(game, mine) : [],
    },
  };
}
