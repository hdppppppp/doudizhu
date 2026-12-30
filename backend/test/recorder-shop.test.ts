import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { DatabaseService } from '../src/database/database.service';
import { RECORDER_DAY, recorderSource } from '../src/wallet/recorder';

type Json = Record<string, any>;
type Player = { token: string; user: { id: string; username: string } };
let app: INestApplication, url: string;
const users: Player[] = [], rooms = new Set<string>();
const db = () => app.get(DatabaseService);
before(async () => { app = await createApp(); await app.listen(0,'127.0.0.1'); url = await app.getUrl(); });
after(async () => {
  if (!app) return;
  try {
    if (rooms.size) await db().query('DELETE FROM rooms WHERE id=ANY($1::uuid[])',[[...rooms]]);
    if (users.length) await db().query('DELETE FROM users WHERE id=ANY($1::uuid[])',[users.map(p => p.user.id)]);
  } finally { await app.close(); }
});
async function http(path: string, player?: Player, body?: unknown): Promise<Json> {
  const response = await fetch(url + '/v1/' + path,{ method: body === undefined ? 'GET' : 'POST',
    headers: { ...(player ? {Authorization:'Bearer ' + player.token} : {}),
      'Content-Type':'application/json', 'X-Rongxia-Economy':'2' },
    body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000) });
  const data = await response.json() as Json;
  if (!response.ok) throw Object.assign(new Error(data.error),{status:response.status});
  return data;
}
async function player() {
  const p = await http('auth/register',undefined,{username:'shop_' + randomUUID().replaceAll('-','').slice(0,14),password:randomUUID()}) as Player;
  users.push(p); await http('wallet/activate',p,{}); return p;
}
const purchase = (p: Player, quantity = 1, productId = 'recorder-round', requestId = randomUUID()) =>
  http('wallet/purchases',p,{productId,quantity,requestId});
const reject = (result: Promise<unknown>, message: string) => assert.rejects(result,{message});
const use = (p: Player, requestId = randomUUID()) => http('wallet/recorder/start',p,{requestId});
const move = (p: Player, room: Json, action: string, extra: Json = {}) => http('rooms/' + room.roomId + '/' + action,p,
  {gameId:room.game.gameId,version:room.game.version,...extra});
async function open(p: Player, requestId = randomUUID(), tierId = 'casual') {
  const room = await http('rooms/quick',p,{economyVersion:2,tierId,requestId}); rooms.add(room.roomId); return room;
}
async function close(p: Player, room: Json) {
  const result={phase:'settled',landlord:0,winner:0,scores:[2,-1,-1],multiplier:1,deadline:0};
  await db().query('UPDATE rooms SET game=game || $1::jsonb WHERE id=$2',[result,room.roomId]);
  await move(p,room,'leave',{requestId:randomUUID()});
}

test('recorder priority uses exact server expiry and falls back to rounds only after expiry',() => {
  assert.equal(recorderSource(5,1001,1000),'day');
  assert.equal(recorderSource(5,1000,1000),'round');
  assert.equal(recorderSource(0,1000,1000),'none');
  assert.equal(recorderSource(0,1001,1000),'day');
});

test('shop authenticates, sells individual units and bulk quantities at server-owned prices',async () => {
  await reject(http('wallet/purchases',undefined,{productId:'recorder-round',quantity:1,requestId:randomUUID()}),'LOGIN_REQUIRED');
  await reject(http('wallet/recorder/start',undefined,{requestId:randomUUID()}),'LOGIN_REQUIRED');
  const p = await player();
  const initial = await http('wallet',p);
  assert.deepEqual(initial.recorder,{rounds:0,expiresAt:0,dayActive:false});
  assert.deepEqual(initial.products.map((x:Json) => [x.id,x.price]),[['recorder-round',50],['recorder-day',1000]]);
  assert.equal((await purchase(p)).balance,9950);
  const bulk = await purchase(p,12);
  assert.equal(bulk.balance,9350); assert.equal(bulk.recorder.rounds,13);
  const entries = (await http('wallet/entries',p)).items.filter((x:Json) => x.kind === 'purchase');
  assert.deepEqual(entries.map((x:Json) => x.delta).sort((a:number,b:number) => a-b),[-600,-50]);
  assert.equal(entries[0].metadata.quantity,12);
  const sums = (await db().query('SELECT sum(n.delta)::text AS sum FROM wallet_entries n JOIN wallet_events e ON e.id=n.event_id WHERE e.user_id=$1 AND e.kind=$2',[p.user.id,'purchase'])).rows;
  assert.equal(sums[0].sum,'0');
});

test('permanent frames are account-owned, auto-equipped, switchable for free and separate from recorders', async () => {
  const p = await player(), other = await player();
  const equip = (productId: string | null) => http('wallet/avatar-frame',p,{productId});
  const initial = await purchase(p,3);
  assert.deepEqual(initial.avatarFrames.products.map((x:Json) => [x.id,x.price]),
    [['frame-lotus',1200],['frame-neon',1800],['frame-bunny',2000]]);
  assert.deepEqual(initial.avatarFrames.owned,[]);
  assert.equal(initial.avatarFrames.equipped,null);
  await reject(http('wallet/avatar-frame',undefined,{productId:null}),'LOGIN_REQUIRED');
  await reject(equip('frame-lotus'),'FRAME_NOT_OWNED');
  await reject(http('wallet/avatar-frame',p,{}),'BAD_REQUEST');
  await reject(http('wallet/avatar-frame',p,{productId:null,userId:other.user.id}),'BAD_REQUEST');
  await reject(purchase(p,2,'frame-lotus'),'INVALID_SHOP_PURCHASE');
  const first = await purchase(p,1,'frame-lotus');
  assert.equal(first.balance,initial.balance-1200);
  assert.deepEqual(first.recorder,initial.recorder);
  assert.deepEqual(first.avatarFrames.owned,['frame-lotus']);
  assert.equal(first.avatarFrames.equipped,'frame-lotus');
  const second = await purchase(p,1,'frame-neon');
  assert.equal(second.avatarFrames.equipped,'frame-neon');
  const changed = await equip('frame-lotus');
  assert.equal(changed.avatarFrames.equipped,'frame-lotus');
  assert.equal(changed.version,second.version+1);
  assert.deepEqual((await http('wallet',p)).avatarFrames,changed.avatarFrames);
  assert.equal((await equip('frame-lotus')).version,changed.version);
  const removed = await equip(null);
  assert.equal(removed.avatarFrames.equipped,null);
  assert.deepEqual(removed.avatarFrames.owned,['frame-lotus','frame-neon']);
  assert.equal(removed.balance,second.balance);
  assert.deepEqual((await http('wallet',other)).avatarFrames,initial.avatarFrames);
});

test('racing purchases, retries and reserved beans cannot double-charge a frame or bypass its price', async () => {
  const p = await player(), id = randomUUID();
  await db().query('UPDATE wallets SET reserved=8001 WHERE user_id=$1',[p.user.id]);
  await reject(purchase(p,1,'frame-bunny',id),'INSUFFICIENT_BEANS');
  await db().query('UPDATE wallets SET reserved=8000 WHERE user_id=$1',[p.user.id]);
  const first = await Promise.all([purchase(p,1,'frame-bunny',id),purchase(p,1,'frame-bunny',id)]);
  assert.deepEqual(first[0],first[1]);
  assert.equal(first[0].available,0);
  await reject(purchase(p,1,'frame-bunny'),'FRAME_ALREADY_OWNED');
  await reject(purchase(p,1,'recorder-round',id),'REQUEST_CONFLICT');
  await db().query('UPDATE wallets SET reserved=0 WHERE user_id=$1',[p.user.id]);
  const race = await Promise.allSettled([purchase(p,1,'frame-lotus'),purchase(p,1,'frame-lotus')]);
  assert.equal(race.filter(x => x.status === 'fulfilled').length,1);
  assert.equal((race.find(x => x.status === 'rejected') as PromiseRejectedResult).reason.message,'FRAME_ALREADY_OWNED');
  const wallet = await http('wallet',p);
  assert.equal(wallet.balance,6800);
  assert.deepEqual(wallet.avatarFrames.owned,['frame-bunny','frame-lotus']);
  const entries = (await http('wallet/entries',p)).items.filter((x:Json) => x.kind === 'purchase');
  assert.deepEqual(entries.map((x:Json) => x.delta).sort((a:number,b:number) => a-b),[-2000,-1200]);
});

test('forged price, inventory, owner, time, invalid quantities and unknown products cannot mutate balances',async () => {
  const p = await player(), victim = await player();
  for (const quantity of [0,-1,1.5,1000,'1',null,9007199254740992]) {
    await reject(http('wallet/purchases',p,{productId:'recorder-round',quantity,requestId:randomUUID()}),'INVALID_SHOP_PURCHASE');
  }
  for (const extra of [{price:0},{cost:-50},{userId:victim.user.id},{recorder:{rounds:999}},{expiresAt:Date.now()+RECORDER_DAY}]) {
    await reject(http('wallet/purchases',p,{productId:'recorder-round',quantity:1,requestId:randomUUID(),...extra}),'INVALID_SHOP_PURCHASE');
  }
  await reject(purchase(p,1,'free-recorder'),'INVALID_SHOP_PURCHASE');
  await reject(http('wallet/purchases',p,{productId:'recorder-round',quantity:1,requestId:''}),'BAD_REQUEST');
  await reject(http('wallet/recorder/start',p,{requestId:randomUUID(),source:'day',userId:victim.user.id}),'BAD_REQUEST');
  assert.equal((await http('wallet',p)).balance,10000);
  assert.equal((await http('wallet',victim)).recorder.rounds,0);
});

test('concurrent purchase retries grant and debit once, conflicting reuse is rejected and balances cannot overspend',async () => {
  const p = await player(), id = randomUUID();
  const results = await Promise.all(Array.from({length:6},() => purchase(p,4,'recorder-round',id)));
  assert.ok(results.every(x => x.balance === 9800 && x.recorder.rounds === 4));
  await reject(purchase(p,5,'recorder-round',id),'REQUEST_CONFLICT');
  await reject(purchase(p,4,'recorder-day',id),'REQUEST_CONFLICT');
  await db().query('UPDATE wallets SET balance=50 WHERE user_id=$1',[p.user.id]);
  const race = await Promise.allSettled([purchase(p),purchase(p)]);
  assert.equal(race.filter(x => x.status === 'fulfilled').length,1);
  assert.equal((race.find(x => x.status === 'rejected') as PromiseRejectedResult).reason.message,'INSUFFICIENT_BEANS');
  const wallet = await http('wallet',p);
  assert.equal(wallet.balance,0); assert.equal(wallet.recorder.rounds,5);
});

test('day purchases extend unexpired time, restart expired time and preserve existing rounds',async () => {
  const p = await player(); await purchase(p,3);
  const before = Date.now(), first = await purchase(p,1,'recorder-day');
  assert.ok(first.recorder.expiresAt >= before+RECORDER_DAY);
  const second = await purchase(p,2,'recorder-day');
  assert.equal(second.recorder.expiresAt,first.recorder.expiresAt+2*RECORDER_DAY);
  assert.equal(second.recorder.rounds,3);
  await db().query('UPDATE wallets SET recorder_expires_at=$2 WHERE user_id=$1',[p.user.id,Date.now()-1]);
  const renewedAt = Date.now(), renewed = await purchase(p,1,'recorder-day');
  assert.ok(renewed.recorder.expiresAt >= renewedAt+RECORDER_DAY);
  assert.ok(renewed.recorder.expiresAt <= Date.now()+RECORDER_DAY);
});

test('opening a game automatically consumes one round, retry/refresh never consumes again and unavailable inventory stays disabled',async () => {
  const p = await player(); await purchase(p,2);
  const id = randomUUID();
  const [a,b] = await Promise.all([open(p,id),open(p,id)]);
  assert.equal(a.game.gameId,b.game.gameId);
  assert.equal(a.game.props.recorderActive,true); assert.equal(a.game.props.recorderSource,'round');
  assert.equal(a.game.recorder.reduce((sum:number,n:number) => sum+n,0),37);
  assert.equal(a.wallet.recorder.rounds,1); assert.equal(a.game.props.recorder,0);
  assert.equal((await open(p)).game.gameId,a.game.gameId);
  assert.equal((await http('rooms/current',p)).game.props.recorderActive,true);
  assert.equal((await http('wallet',p)).recorder.rounds,1);
  await reject(move(p,a,'use-prop',{prop:'recorder',recorderActive:true}),'PROP_ALREADY_USED');
  await close(p,a);
  const next = await open(p); assert.equal(next.game.props.recorderActive,true);
  await close(p,next);
  const empty = await open(p); assert.equal(empty.game.props.recorderActive,false);
  assert.equal('recorder' in empty.game,false);
  await reject(move(p,empty,'use-prop',{prop:'recorder',recorder:999,recorderSource:'day'}),'PROP_EMPTY');
});

test('day entitlement wins over rounds, stays active until this game ends and expiry affects the next game',async () => {
  const p = await player(); await purchase(p,2); await purchase(p,1,'recorder-day');
  const first = await open(p);
  assert.equal(first.game.props.recorderSource,'day'); assert.equal(first.wallet.recorder.rounds,2);
  await db().query('UPDATE wallets SET recorder_expires_at=$2 WHERE user_id=$1',[p.user.id,Date.now()-1]);
  assert.equal((await http('rooms/current',p)).game.props.recorderActive,true);
  await close(p,first);
  const second = await open(p); assert.equal(second.game.props.recorderSource,'round');
  assert.equal(second.wallet.recorder.rounds,1);
});

test('next game and failed entry share atomic inventory updates with their game transaction',async () => {
  const p = await player(); await purchase(p,2);
  await reject(open(p,randomUUID(),'standard'),'INSUFFICIENT_BEANS');
  assert.equal((await http('wallet',p)).recorder.rounds,2);
  let room = await open(p);
  const stored = (await db().query('SELECT game FROM rooms WHERE id=$1',[room.roomId])).rows[0].game;
  Object.assign(stored,{phase:'settled',landlord:0,winner:0,scores:[2,-1,-1],deadline:0});
  await db().query('UPDATE rooms SET game=$2 WHERE id=$1',[room.roomId,stored]);
  room = await http('rooms/current',p);
  const request = {economyVersion:2,tierId:'casual',requestId:randomUUID()};
  const [a,b] = await Promise.all([move(p,room,'next',request),move(p,room,'next',request)]);
  assert.equal(a.game.gameId,b.game.gameId); assert.notEqual(a.game.gameId,room.game.gameId);
  assert.equal(a.wallet.recorder.rounds,0); assert.equal(a.game.props.recorderActive,true);
  const before = await http('wallet',p);
  await reject(purchase(p,999),'INSUFFICIENT_BEANS');
  const after = await http('wallet',p);
  assert.equal(after.balance,before.balance); assert.deepEqual(after.recorder,before.recorder);
  assert.equal(after.reserved,before.reserved);
});

test('purchases cannot spend reserved beans and checked inventory limits do not debit coins',async () => {
  const p = await player();
  const room = await open(p);
  const before = await http('wallet',p);
  assert.equal(before.balance,10000); assert.equal(before.available,10000-room.economy.reservedAmount);
  await reject(purchase(p,Math.floor(before.available/50)+1),'INSUFFICIENT_BEANS');
  assert.equal((await http('wallet',p)).balance,10000);
  await http('wallet/claims/daily',p,{requestId:randomUUID()});
  const bought = await purchase(p,40);
  assert.equal(bought.balance,10000); assert.equal(bought.reserved,before.reserved); assert.equal(bought.available,before.available);
  assert.equal((await http('rooms/current',p)).game.props.recorderActive,false,'mid-game purchase applies next game');
  await close(p,room);
  await db().query('UPDATE wallets SET balance=100000,recorder_rounds=9007199254740991 WHERE user_id=$1',[p.user.id]);
  await reject(purchase(p),'INVENTORY_LIMIT');
  assert.equal((await http('wallet',p)).balance,100000);
  await db().query('UPDATE wallets SET recorder_rounds=0,recorder_expires_at=8640000000000000 WHERE user_id=$1',[p.user.id]);
  await reject(purchase(p,1,'recorder-day'),'INVENTORY_LIMIT');
  assert.equal((await http('wallet',p)).balance,100000);
  assert.equal((await purchase(p,999)).recorder.rounds,999);
});

test('offline authorizations share account inventory, are idempotent and never expose another account',async () => {
  const p = await player(), other = await player(); await purchase(p,2);
  const id = randomUUID();
  const results = await Promise.all([use(p,id),use(p,id),use(p,id)]);
  assert.ok(results.every(x => x.source === 'round' && x.wallet.recorder.rounds === 1));
  assert.equal((await use(other,id)).source,'none');
  assert.equal((await http('wallet',p)).recorder.rounds,1);
  const race = await Promise.all([use(p),use(p)]);
  assert.deepEqual(race.map(x => x.source).sort(),['none','round']);
  await purchase(p,1,'recorder-day');
  assert.equal((await use(p)).source,'day');
  assert.equal((await use(p,id)).source,'round','old game authorization is stable after a purchase');
});

test('friends consume only their own inventory and redealing keeps all activations without another debit',async () => {
  const group = await Promise.all([player(),player(),player()]);
  await purchase(group[0],2); await purchase(group[1],1,'recorder-day');
  let room = await http('rooms',group[0],{}); rooms.add(room.roomId);
  for (const p of group.slice(1)) await http('rooms/' + room.roomId + '/join',p,{});
  for (const p of group.slice(1)) await http('rooms/' + room.roomId + '/ready',p,{});
  room = await http('rooms/' + room.roomId + '/start',group[0],{});
  const sources = ['round','day','none'];
  for (const [i,p] of group.entries()) {
    const own = await http('rooms/current',p);
    assert.equal(own.game.props.recorderSource,sources[i]);
    assert.equal(own.game.props.recorderActive,i < 2);
    assert.equal('hands' in own.game,false); assert.equal('recorder_uses' in own,false);
  }
  for (let i = 0; i < 3; i++) room = await move(group[room.game.turn],room,'bid',{bid:0});
  assert.equal(room.game.deal,2);
  assert.equal((await http('wallet',group[0])).recorder.rounds,1);
  assert.equal((await http('rooms/current',group[0])).game.recorder.reduce((a:number,b:number) => a+b,0),37);
});
