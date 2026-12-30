import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { DatabaseService } from '../src/database/database.service';
import { RoomsService } from '../src/rooms/rooms.service';
import { WalletService } from '../src/wallet/wallet.service';
import { coinDay, coinDelta, TIERS } from '../src/wallet/economy';
import type { GameState } from '../src/game';
import { WebSocket } from 'ws';

// These tests create their own accounts; direct SQL below only prepares their fixtures.
type Json = Record<string, any>;
type Player = { token:string; user:{id:string;username:string} };
let app: INestApplication, url:string;
const players:Player[] = [], rooms = new Set<string>();
const db = () => app.get(DatabaseService);
before(async () => { app = await createApp(); await app.listen(0,'127.0.0.1'); url=await app.getUrl(); });
after(async () => {
  if (!app) return;
  if (rooms.size) await db().query('DELETE FROM rooms WHERE id=ANY($1::uuid[])',[[...rooms]]);
  if (players.length) await db().query('DELETE FROM users WHERE id=ANY($1::uuid[])',[players.map(p=>p.user.id)]);
  await app.close();
});
async function http(path:string, player?:Player, body?:unknown, legacy=false):Promise<Json> {
  const response = await fetch(url+'/v1/'+path,{method:body===undefined?'GET':'POST',headers:{
    ...(player?{Authorization:'Bearer '+player.token}:{}),...(!legacy?{'X-Rongxia-Economy':'1'}:{}),'Content-Type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(10000)});
  const data = await response.json() as Json;
  if (!response.ok) throw Object.assign(new Error(data.error),{status:response.status});
  return data;
}
async function player() {
  const p = await http('auth/register',undefined,{username:'bean_'+randomBytes(7).toString('hex'),password:randomUUID()}) as Player;
  players.push(p); await http('wallet/activate',p,{}); return p;
}
const key = () => randomUUID();
async function open(p:Player, body:Json={economyVersion:1,tierId:'casual',requestId:key()}) {
  const room=await http('rooms/quick',p,body); rooms.add(room.roomId); return room;
}
const move=(p:Player,r:Json,action:string,body:unknown,legacy=false)=>http('rooms/'+r.roomId+'/'+action,p,body,legacy);
async function fixture(room:Json, patch:Partial<GameState>) {
  const row=(await db().query<{game:Json}>('SELECT game FROM rooms WHERE id=$1',[room.roomId])).rows[0];
  Object.assign(row.game,patch);
  await db().query('UPDATE rooms SET game=$2 WHERE id=$1',[room.roomId,row.game]);
  return row.game;
}
const reject=(promise:Promise<unknown>,message:string)=>assert.rejects(promise,{message});

test('coin formula caps the common multiplier, preserves all seats and covers the largest loss',()=>{
  for(const tier of Object.values(TIERS)) for(const multiplier of [1,8,64,256,1048576]) for(const landlord of [0,1,2]) for(const winner of [0,1,2]) {
    const game={multiplier,landlord,winner,economy:{...tier,economyVersion:1,ownerId:'fixture'}};
    const delta=coinDelta(game as Parameters<typeof coinDelta>[0]);
    assert.ok(Math.abs(delta)<=tier.reservedAmount); assert.ok(tier.entryMinimum+delta>=0);
    const u=tier.baseCoins*Math.min(multiplier,tier.multiplierCap);
    assert.equal(delta,landlord===0?(winner===landlord?2*u:-2*u):(winner===landlord?-u:u));
  }
  assert.equal(coinDay(Date.parse('2026-01-01T15:59:59Z')),'2026-01-01');
  assert.equal(coinDay(Date.parse('2026-01-01T16:00:00Z')),'2026-01-02');
});

test('activation and daily grants are atomic across devices and retries',async()=>{
  await reject(http('wallet'),'LOGIN_REQUIRED');
  const p=await player();
  const activations=await Promise.all(Array.from({length:5},()=>http('wallet/activate',p,{})));
  assert.ok(activations.every(w=>w.balance===10000&&w.reserved===0));
  const request={requestId:key()};
  const outcomes=await Promise.allSettled([http('wallet/claims/daily',p,request),http('wallet/claims/daily',p,request)]);
  assert.ok(outcomes.every(o=>o.status==='fulfilled'&&o.value.balance===12000));
  await reject(http('wallet/claims/daily',p,{requestId:key()}),'DAILY_ALREADY_CLAIMED');
  await reject(http('wallet/claims/relief',p,request),'REQUEST_CONFLICT');
  const entries=await http('wallet/entries',p);
  assert.equal(entries.items.filter((e:Json)=>e.kind==='welcome').length,1);
  assert.equal(entries.items.filter((e:Json)=>e.kind==='daily').length,1);
});

test('low-balance grants use total funds, top up only the gap and enforce two claims per server day',async()=>{
  const p=await player();
  await reject(http('wallet/claims/relief',p,{requestId:key()}),'RELIEF_NOT_ELIGIBLE');
  await db().query('UPDATE wallets SET balance=1600 WHERE user_id=$1',[p.user.id]);
  const request={requestId:key()};
  assert.equal((await http('wallet/claims/relief',p,request)).balance,3000);
  await db().query('UPDATE wallets SET balance=0 WHERE user_id=$1',[p.user.id]);
  assert.equal((await http('wallet/claims/relief',p,request)).balance,3000);
  assert.equal((await http('wallet',p)).balance,0,'a late retry returns the original response without a second grant');
  assert.equal((await http('wallet/claims/relief',p,{requestId:key()})).balance,3000);
  await db().query('UPDATE wallets SET balance=0 WHERE user_id=$1',[p.user.id]);
  await reject(http('wallet/claims/relief',p,{requestId:key()}),'RELIEF_EXHAUSTED');
  const grants=(await http('wallet/entries',p)).items.filter((e:Json)=>e.kind==='relief');
  assert.deepEqual(grants.map((e:Json)=>e.delta).sort((a:number,b:number)=>a-b),[1400,3000]);
  const next=await app.get(WalletService).claim(p.user,'relief',{requestId:key()},Date.now()+86400000) as Json;
  assert.equal(next.balance,3000); assert.equal(next.reliefUsed,1);
});

test('opening reserves once, rejects unaffordable tiers and blocks every legacy room path',async()=>{
  const p=await player();
  await reject(open(p,{economyVersion:1,tierId:'standard',requestId:key()}),'INSUFFICIENT_BEANS');
  assert.equal((await http('wallet',p)).reserved,0);
  await reject(http('rooms/current',p),'ROOM_NOT_FOUND');
  const request={economyVersion:1,tierId:'casual',requestId:key()};
  const [a,b]=await Promise.all([open(p,request),open(p,request)]);
  assert.equal(a.game.gameId,b.game.gameId);
  assert.equal(a.wallet.balance,10000); assert.equal(a.wallet.reserved,1280); assert.equal(a.wallet.available,8720);
  await reject(http('rooms/current',p,undefined,true),'CLIENT_UPDATE_REQUIRED');
  await reject(http('rooms/'+a.code,p,undefined,true),'CLIENT_UPDATE_REQUIRED');
  await reject(move(p,a,'leave',{},true),'CLIENT_UPDATE_REQUIRED');
  await reject(http('rooms/quick',p,{},true),'CLIENT_UPDATE_REQUIRED');
  const outsider=await player();
  await reject(http('rooms/'+a.code,outsider),'ROOM_NOT_FOUND');
  await reject(http('wallet/claims/relief',p,{requestId:key()}),'RELIEF_NOT_ELIGIBLE');
});

test('forfeit quotes cover unknown, landlord and farmer roles, survive deleted rooms and cannot double-charge',async()=>{
  for(const landlord of [null,0,1]) {
    const p=await player(), r=await open(p);
    const game=await fixture(r,{landlord,deadline:Date.now()+60000});
    const loss=landlord===1?640:1280;
    const body={gameId:game.gameId,version:game.version,confirmLoss:loss,requestId:key()};
    await reject(move(p,r,'leave',{...body,confirmLoss:1,requestId:key()}),'FORFEIT_QUOTE_CHANGED');
    await move(p,r,'leave',body); await move(p,r,'leave',body);
    const wallet=await http('wallet',p); assert.equal(wallet.balance,10000-loss); assert.equal(wallet.reserved,0);
    const result=(await db().query('SELECT result FROM coin_games WHERE game_id=$1',[game.gameId])).rows[0].result;
    assert.equal(result.reason,'forfeit'); assert.equal(result.delta,-loss);
    assert.equal((await http('wallet/entries',p)).items.filter((e:Json)=>e.kind==='forfeit').length,1);
    const history=await http('rooms/history?mode=quick',p);
    assert.equal(history.summary.total,1); assert.equal(history.summary.wins,0);
    assert.equal(history.summary.beans,-loss); assert.equal(history.summary.coinGames,1);
    assert.equal(history.records[0].gameId,game.gameId);
    assert.equal(history.records[0].landlord,landlord);
    assert.equal(history.records[0].economy.reason,'forfeit');
    assert.equal(history.records[0].economy.delta,-loss);
    assert.equal(history.records[0].economy.balanceAfter,wallet.balance);
    assert.ok(!/ownerId|userId|participants|token/.test(JSON.stringify(history)));
    assert.equal(history.records[0].replayAvailable,true);
    const archive=await http('rooms/history/'+game.gameId+'/replay',p);
    assert.equal(archive.record.economy.reason,'forfeit');
    assert.equal(archive.replay.version,1);
    assert.equal(archive.replay.deals.length,1);

  }
});

test('last play settles capped coins with the board, replayed next opens exactly one new deal',async()=>{
  const p=await player(), r=await open(p);
  const game=await fixture(r,{phase:'play',landlord:0,turn:0,hands:[['3H'],['4D'],['5C']],plays:[1,1,1],
    highBid:1,multiplier:256,target:null,deadline:Date.now()+60000});
  const settled=await move(p,r,'play',{gameId:game.gameId,version:game.version,cards:['3H']});
  assert.equal(settled.game.phase,'settled'); assert.equal(settled.game.scores[0],512);
  assert.equal(settled.economy.settlement.delta,1280); assert.equal(settled.wallet.balance,11280); assert.equal(settled.wallet.reserved,0);
  await app.get(RoomsService).realtime(r.roomId); await http('rooms/current',p);
  assert.equal((await http('wallet',p)).balance,11280);
  const body={gameId:game.gameId,version:settled.game.version,economyVersion:1,tierId:'casual',requestId:key()};
  const [a,b]=await Promise.all([move(p,r,'next',body),move(p,r,'next',body)]);
  assert.equal(a.game.gameId,b.game.gameId); assert.notEqual(a.game.gameId,game.gameId);
  assert.equal((await http('wallet',p)).reserved,1280);
  assert.equal((await http('wallet/entries',p)).items.filter((e:Json)=>e.kind==='normal').length,1);
  const history=await http('rooms/history?mode=quick',p);
  assert.equal(history.summary.total,1); assert.equal(history.summary.coinGames,1);
  assert.equal(history.summary.score,512); assert.equal(history.summary.beans,1280);
  assert.equal(history.records[0].gameId,game.gameId);
  assert.equal(history.records[0].economy.multiplier,64);
  assert.equal(history.records[0].economy.reason,'normal');
  assert.equal(history.records[0].economy.delta,1280);
  assert.equal(history.records[0].economy.balanceAfter,11280);

});

test('forfeit accepts intervening moves and a lower final quote, never a different game',async()=>{
  const p=await player(),r=await open(p),old=r.game;
  await fixture(r,{landlord:1,version:old.version+3,deadline:Date.now()+60000});
  await reject(move(p,r,'leave',{gameId:key(),version:old.version,confirmLoss:1280,requestId:key()}),'STALE_GAME');
  await move(p,r,'leave',{gameId:old.gameId,version:old.version,confirmLoss:1280,requestId:key()});
  assert.equal((await http('wallet',p)).balance,9360);
});

test('natural completion wins a race with forfeit, sweeper settles unseen deals and voids proven orphan rooms',async()=>{
  const p=await player(), r=await open(p);
  const game=await fixture(r,{phase:'play',landlord:0,turn:0,hands:[['3H'],['4D'],['5C']],plays:[1,1,1],
    highBid:1,multiplier:1,target:null,deadline:1});
  await move(p,r,'leave',{gameId:game.gameId,version:game.version,confirmLoss:1280,requestId:key()});
  assert.equal((await http('wallet',p)).balance,10020);
  const completed=await http('rooms/history?mode=quick',p);
  assert.equal(completed.summary.total,1); assert.equal(completed.summary.wins,1);
  assert.equal(completed.records[0].economy.reason,'normal');
  assert.equal(completed.summary.beans,20);
  const q=await player(), t=await open(q);
  await fixture(t,{phase:'play',landlord:0,turn:0,hands:[['3H'],['4D'],['5C']],plays:[1,1,1],highBid:1,multiplier:1,target:null,deadline:1});
  await app.get(RoomsService).sweep(); await app.get(RoomsService).sweep();
  assert.equal((await http('wallet',q)).balance,10020); assert.equal((await http('wallet',q)).reserved,0);
  const swept=await http('rooms/history?mode=quick',q);
  assert.equal(swept.summary.total,1); assert.equal(swept.summary.beans,20);
  const o=await player(), orphan=await open(o);
  await db().query('DELETE FROM rooms WHERE id=$1',[orphan.roomId]);
  await app.get(RoomsService).sweep(); await app.get(RoomsService).sweep();
  assert.equal((await http('wallet',o)).balance,10000); assert.equal((await http('wallet',o)).reserved,0);
  assert.equal((await http('wallet/entries',o)).items.filter((e:Json)=>e.kind==='void').length,1);
  assert.equal((await http('rooms/history?mode=quick',o)).summary.total,0);
  await reject(http('rooms/history/'+orphan.game.gameId+'/replay',o),'REPLAY_NOT_FOUND');
});

test('legacy classic and friend rooms do not change coins; every balance event is balanced',async()=>{
  const p=await player();
  const free=await http('rooms/quick',p,{},true); rooms.add(free.roomId);
  await fixture(free,{deadline:1});
  const freeResult=await http('rooms/current',p);
  const freeNext=await move(p,free,'next',{gameId:freeResult.game.gameId,version:freeResult.game.version,requestId:key()});
  assert.equal(freeNext.economy,null);assert.equal(freeNext.wallet,null);
  await move(p,free,'leave',{},true);
  const friends=await http('rooms',p,{}); rooms.add(friends.roomId);
  await move(p,friends,'add-bot',{}); await move(p,friends,'add-bot',{}); await move(p,friends,'start',{});
  await move(p,friends,'leave',{});
  assert.equal((await http('wallet',p)).balance,10000); assert.equal((await http('wallet',p)).reserved,0);
  const bad=await db().query(`SELECT e.id FROM wallet_events e JOIN wallet_entries n ON n.event_id=e.id
    WHERE e.user_id=ANY($1::uuid[]) GROUP BY e.id HAVING sum(n.delta)<>0`,[players.map(p=>p.user.id)]);
  assert.equal(bad.rowCount,0);
});

test('thresholds, insufficient rematch and cross-action request reuse leave consistent balances',async()=>{
  const p=await player();
  await db().query('UPDATE wallets SET balance=1999 WHERE user_id=$1',[p.user.id]);
  await reject(open(p),'INSUFFICIENT_BEANS');
  await db().query('UPDATE wallets SET balance=2000 WHERE user_id=$1',[p.user.id]);
  const r=await open(p);
  await fixture(r,{phase:'play',landlord:1,turn:1,hands:[['3H'],['4D'],['5C']],plays:[1,1,1],highBid:1,multiplier:1,target:null,deadline:1});
  const result=await http('rooms/current',p);
  assert.equal(result.wallet.balance,1990);assert.equal(result.wallet.reserved,0);
  await reject(move(p,r,'next',{gameId:result.game.gameId,version:result.game.version,economyVersion:1,tierId:'casual',requestId:key()}),'INSUFFICIENT_BEANS');
  assert.equal((await http('rooms/current',p)).game.gameId,result.game.gameId);
  assert.equal((await http('wallet',p)).reserved,0);
  const q=await player(), id=key();
  const actions=await Promise.allSettled([http('wallet/claims/daily',q,{requestId:id}),open(q,{economyVersion:1,tierId:'casual',requestId:id})]);
  assert.equal(actions.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((actions.find(x=>x.status==='rejected') as PromiseRejectedResult).reason.message,'REQUEST_CONFLICT');
});

test('ledger pagination keeps microsecond ordering and isolates accounts',async()=>{
  const p=await player(), other=await player();
  for(let day=1;day<=34;day++) await app.get(WalletService).claim(p.user,'daily',{requestId:key()},Date.UTC(2025,0,day));
  await db().query("UPDATE wallet_events SET created_at='2025-06-01T01:02:03.123456Z' WHERE user_id=$1",[p.user.id]);
  const first=await http('wallet/entries',p);assert.equal(first.items.length,30);assert.ok(first.nextCursor);
  const second=await http('wallet/entries?cursor='+encodeURIComponent(first.nextCursor),p);
  assert.equal(second.items.length,5);assert.equal(second.nextCursor,null);
  assert.equal(new Set([...first.items,...second.items].map(x=>x.id)).size,35);
  assert.equal((await http('wallet/entries?cursor='+encodeURIComponent(first.nextCursor),other)).items.length,0);
  await reject(http('wallet/entries?cursor='+Buffer.from(JSON.stringify({at:'2025-01-01',id:'x'.repeat(36)})).toString('base64url'),p),'BAD_REQUEST');
});

test('WebSocket coin commands and wallet pushes retain private room ownership across restart',async()=>{
  const p=await player();
  const ws=new WebSocket(url.replace('http:','ws:')+'/v1/live',{headers:{Authorization:'Bearer '+p.token,'X-Rongxia-Economy':'1'}});
  const queue:Json[]=[],listeners=new Set<()=>void>();
  ws.on('error',()=>{});ws.on('message',data=>{queue.push(JSON.parse(data.toString()));for(const listener of listeners)listener();});
  function next(predicate:(f:Json)=>boolean):Promise<Json>{return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{listeners.delete(check);reject(new Error('wallet WS timeout'));},5000);
    function check(){const index=queue.findIndex(predicate);if(index>=0){clearTimeout(timer);listeners.delete(check);resolve(queue.splice(index,1)[0]);}}
    listeners.add(check);check();
  });}
  try {
    await next(f=>f.type==='ready');
    ws.send(JSON.stringify({id:'bean_open',action:'quick',body:{economyVersion:1,tierId:'casual',requestId:key()}}));
    const response=await next(f=>f.id==='bean_open');assert.equal(response.error,undefined);
    const r=response.room;rooms.add(r.roomId);assert.equal(r.wallet.reserved,1280);
    await http('wallet/claims/daily',p,{requestId:key()});
    const pushed=await next(f=>f.type==='wallet'&&f.wallet.balance===12000);assert.equal(pushed.wallet.reserved,1280);
    ws.terminate();
    await app.close();app=await createApp();await app.listen(0,'127.0.0.1');url=await app.getUrl();
    const resumed=await http('rooms/current',p);assert.equal(resumed.game.gameId,r.game.gameId);
    assert.equal(resumed.wallet.balance,12000);assert.equal(resumed.wallet.reserved,1280);
  } finally {ws.terminate();}
});
