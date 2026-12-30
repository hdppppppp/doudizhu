import { HttpException, Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { Client } from 'pg';
import { WebSocket, WebSocketServer } from 'ws';
import { AuthService, type Session } from '../auth/auth.service';
import { RoomsService } from './rooms.service';
import { WalletService } from '../wallet/wallet.service';

type Peer = {
  ws: WebSocket; authorization: string; session: Session; roomId: string | null;
  alive: boolean; busy: number; window: number; count: number; fingerprint: string; seq: number; economy: boolean;
};
const actions = new Set(['create', 'quick', 'preview', 'refresh', 'join', 'ready', 'unready',
  'add-bot', 'remove-bot', 'start', 'leave', 'bid', 'double', 'play', 'pass', 'use-prop', 'reveal', 'next']);

function reason(error: unknown) {
  const body = error instanceof HttpException ? error.getResponse() : null;
  return body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
    ? body.error : 'INTERNAL_ERROR';
}

@Injectable()
export class RoomsLive implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly server = new WebSocketServer({ noServer: true, maxPayload: 8192, perMessageDeflate: false });
  private readonly peers = new Set<Peer>();
  private readonly timers = new Map<string, NodeJS.Timeout>();
  private readonly running = new Set<string>();
  private readonly dirty = new Set<string>();
  private listener?: Client;
  private heartbeat?: NodeJS.Timeout;
  private retry?: NodeJS.Timeout;
  private stopped = false;
  private http?: Server;

  constructor(private readonly auth: AuthService, private readonly rooms: RoomsService, private readonly wallets: WalletService) {}

  attach(server: Server) {
    this.http = server;
    server.on('upgrade', this.upgrade);
  }

  private upgrade = (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reject = (status: number) => {
      if (!socket.destroyed) socket.end(`HTTP/1.1 ${status} Rejected\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    };
    socket.on('error', () => {});
    // Tokens stay in the Authorization header, never in URLs or log messages.
    if (request.url !== '/v1/live' || this.stopped) return reject(404);
    if (request.headers.origin) {
      try {
        const origin = new URL(request.headers.origin);
        if (origin.host !== request.headers.host || !['http:', 'https:'].includes(origin.protocol)) return reject(403);
      } catch { return reject(403); }
    }
    if (this.peers.size >= 2048) return reject(503);
    const authorization = request.headers.authorization ?? '';
    const timeout = setTimeout(() => socket.destroy(), 5000);
    void this.auth.authenticate(authorization).then(session => {
      if (socket.destroyed || this.stopped) return;
      if ([...this.peers].filter(p => p.session.user.id === session.user.id).length >= 4) return reject(429);
      this.server.handleUpgrade(request, socket, head, ws => {
        const peer: Peer = { ws, authorization, session, roomId: null, alive: true,
          busy: 0, window: Date.now(), count: 0, fingerprint: '', seq: 0, economy: request.headers['x-rongxia-economy'] === '1' };
        this.peers.add(peer);
        // One chain per connection preserves command/reply order. Limit queued
        // frames before adding work, including while the database is slow.
        let chain = this.initialize(peer);
        ws.on('message', (data, binary) => {
          if (Date.now() - peer.window >= 1000) { peer.window = Date.now(); peer.count = 0; }
          if (binary || ++peer.count > 30 || ++peer.busy > 8) return ws.close(1008, 'Message limit');
          chain = chain.then(() => this.receive(peer, data.toString())).catch(() => {
            this.send(peer, { type: 'error', error: 'INTERNAL_ERROR' });
          }).finally(() => { peer.busy--; });
        });
        ws.on('pong', () => { peer.alive = true; });
        ws.on('error', () => {});
        ws.on('close', () => {
          const id = peer.roomId;
          this.peers.delete(peer);
          if (id) this.cancelUnused(id);
        });
      });
    }).catch(error => reject(error instanceof HttpException ? error.getStatus() : 503))
      .finally(() => clearTimeout(timeout));
  };

  private send(peer: Peer, message: object) {
    if (peer.ws.readyState !== WebSocket.OPEN) return;
    if (peer.ws.bufferedAmount > 256 * 1024) return peer.ws.close(1013, 'Resync required');
    peer.ws.send(JSON.stringify({ ...message, seq: ++peer.seq }));
  }

  private async initialize(peer: Peer) {
    try {
      const room = await this.rooms.read(peer.session.user,undefined,peer.economy);
      peer.roomId = room.roomId;
      this.send(peer, { type: 'ready', room });
      this.changed(room.roomId);
    } catch (error) {
      const code = reason(error);
      this.send(peer, { type: 'ready', room: null, ...(code === 'ROOM_NOT_FOUND' ? {} : { error: code }) });
      if (code !== 'ROOM_NOT_FOUND') peer.ws.close(1011, 'Initialization failed');
    }
  }

  private async receive(peer: Peer, text: string) {
    if (peer.ws.readyState !== WebSocket.OPEN) return;
    let id: string | undefined, action: string | undefined;
    try {
      const input = JSON.parse(text);
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          typeof input.id !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(input.id) ||
          typeof input.action !== 'string' || !actions.has(input.action)) {
        return this.send(peer, { type: 'error', error: 'BAD_REQUEST' });
      }
      id = input.id; action = input.action;
      // Recheck expiration/revocation on every command. The same HTTP service
      // still owns authorization, transaction locks and exact game versions.
      peer.session = await this.auth.authenticate(peer.authorization);
      const user = peer.session.user;
      const room = action === 'create' || action === 'quick' ? await this.rooms.create(user, action === 'quick',input.body,peer.economy) :
        action === 'preview' ? await this.rooms.read(user, typeof input.code === 'string' ? input.code : '',peer.economy) :
          action === 'refresh' ? await this.rooms.read(user,undefined,peer.economy) :
            await this.rooms.command(user, typeof input.roomId === 'string' ? input.roomId : '', action!, input.body,peer.economy);
      const old = peer.roomId;
      if (action !== 'preview') {
        peer.roomId = action === 'leave' || room.mySeat === null ? null : room.roomId;
        peer.fingerprint = '';
      }
      this.send(peer, { type: 'reply', id, action, room: action === 'leave' ? null : room });
      if (old && old !== peer.roomId) this.cancelUnused(old);
      if (peer.roomId) this.changed(peer.roomId);
    } catch (error) {
      const code = error instanceof SyntaxError ? 'BAD_REQUEST' : reason(error);
      this.send(peer, { type: 'reply', id, action, error: code });
      if (code === 'LOGIN_REQUIRED') peer.ws.close(4001, 'Login required');
    }
  }

  private cancelUnused(id: string) {
    if ([...this.peers].some(p => p.roomId === id)) return;
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
  }

  private changed(id: string) {
    if (this.stopped || ![...this.peers].some(p => p.roomId === id)) return;
    this.dirty.add(id);
    if (this.running.has(id)) return;
    this.running.add(id);
    void this.publish(id).finally(() => {
      this.running.delete(id);
      if (this.dirty.has(id)) this.changed(id);
    });
  }

  private async publish(id: string) {
    this.dirty.delete(id);
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    try {
      const { views, deadline } = await this.rooms.realtime(id);
      if (this.stopped) return;
      for (const peer of this.peers) if (peer.roomId === id) {
        const room = views.get(peer.session.user.id) ?? null;
        if (room?.economy && !peer.economy) {
          this.send(peer,{type:'error',error:'CLIENT_UPDATE_REQUIRED'});
          peer.roomId = null;
          continue;
        }
        // Ignore serverTime-only differences without sending idle snapshots.
        const fingerprint = JSON.stringify(room, (key, value) => key === 'serverTime' ? undefined : value);
        if (fingerprint !== peer.fingerprint) {
          this.send(peer, { type: 'snapshot', room });
          peer.fingerprint = fingerprint;
        }
        if (!room) peer.roomId = null;
      }
      if (deadline !== null && [...this.peers].some(p => p.roomId === id)) {
        this.timers.set(id, setTimeout(() => this.changed(id), Math.max(5, Math.min(2_147_483_647, deadline - Date.now() + 5))));
      }
    } catch {
      for (const peer of this.peers) if (peer.roomId === id) this.send(peer, { type: 'error', error: 'DATABASE_UNAVAILABLE' });
      if (!this.stopped) this.timers.set(id, setTimeout(() => this.changed(id), 1500));
    }
  }

  async onApplicationBootstrap() {
    await this.listen();
    this.heartbeat = setInterval(() => {
      for (const peer of this.peers) {
        if (!peer.alive) { peer.ws.terminate(); continue; }
        peer.alive = false;
        peer.ws.ping();
        void this.auth.authenticate(peer.authorization).catch(error => {
          if (reason(error) === 'LOGIN_REQUIRED') peer.ws.close(4001, 'Login required');
          else peer.ws.close(1011, 'Session check unavailable');
        });
      }
    }, 15_000);
  }

  private async listen() {
    const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
    this.listener = client;
    let failed = false;
    const lost = () => {
      if (failed || this.stopped) return;
      failed = true;
      void client.end().catch(() => {});
      Logger.warn('Realtime notification connection interrupted', 'RoomsLive');
      this.retry = setTimeout(() => { void this.listen().catch(() => {}); }, 1000);
    };
    client.on('error', lost);
    client.on('end', lost);
    client.on('notification', event => {
      const payload = event.payload ?? '';
      if (/^room:[a-f0-9-]{36}$/.test(payload)) this.changed(payload.slice(5));
      else if (/^wallet:[a-f0-9-]{36}$/.test(payload)) {
        const id = payload.slice(7);
        const peers = [...this.peers].filter(peer => peer.economy && peer.session.user.id === id);
        if (peers.length) void this.wallets.get(peers[0].session.user).then(wallet => {
          for (const peer of peers) this.send(peer,{type:'wallet',wallet});
        }).catch(() => {});
      }
      else if (/^session:[a-f0-9]{64}$/.test(payload)) {
        for (const peer of this.peers) if (peer.session.tokenHash.toString('hex') === payload.slice(8)) {
          peer.ws.close(4001, 'Login required');
        }
      }
    });
    try {
      await client.connect();
      await client.query('LISTEN rongxia_live');
      if (this.stopped) { await client.end(); return; }
      // LISTEN is transient. After reconnect, rebuild all affected snapshots
      // to cover commits that happened while notifications were unavailable.
      for (const id of new Set([...this.peers].map(p => p.roomId))) if (id) this.changed(id);
    } catch (error) { lost(); throw error; }
  }

  async onModuleDestroy() {
    this.stopped = true;
    this.http?.off('upgrade', this.upgrade);
    clearInterval(this.heartbeat);
    clearTimeout(this.retry);
    for (const timer of this.timers.values()) clearTimeout(timer);
    for (const peer of this.peers) peer.ws.terminate();
    this.server.close();
    await this.listener?.end().catch(() => {});
  }
}
