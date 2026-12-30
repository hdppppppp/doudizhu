import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import type { INestApplication } from '@nestjs/common';
import { createApp } from '../src/app';
import { DatabaseService } from '../src/database/database.service';
import { RoomsService } from '../src/rooms/rooms.service';
import { WalletService } from '../src/wallet/wallet.service';
import { coinDay, coinDeltas, openEconomy, TIERS, type Economy, type SeatAmounts } from '../src/wallet/economy';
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
    ...(player?{Authorization:'Bearer '+player.token}:{}),...(!legacy?{'X-Rongxia-Economy':'2'}:{}),'Content-Type':'application/json'},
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
async function open(p:Player, body:Json={economyVersion:2,tierId:'casual',requestId:key()}) {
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

test('opening balances cap wins and losses independently and split scarce landlord funds fairly',()=>{
  const payout = (openingBalances: SeatAmounts, multiplier: number, winner: number, landlord=0) =>
    coinDeltas({...TIERS.casual, economyVersion:2, openingBalances, ownerId:'fixture', reservedAmount:openingBalances[0]},multiplier,landlord,winner);
  assert.deepEqual(payout([2000,6000,6000],128,0), [2000,-1000,-1000]);
  assert.deepEqual(payout([2000,6000,6000],128,1), [-2000,1000,1000]);
  assert.deepEqual(payout([10000,2000,2000],300,1), [-4000,2000,2000]);
  assert.deepEqual(payout([10000,2000,6000],300,0), [5000,-2000,-3000]);
  assert.deepEqual(payout([5000,2000,8000],400,1), [-5000,2000,3000]);
  assert.deepEqual(payout([5000,8000,2000],400,1), [-5000,3000,2000]);
  assert.deepEqual(payout([6000,2001,6000],128,0,1), [1000,-2001,1001]);
  assert.deepEqual(payout([6000,6000,2001],128,0,2), [1001,1000,-2001]);
  assert.deepEqual(payout([6000,6000,6000],128,0), [2560,-1280,-1280]);
  const old: Economy = {...TIERS.casual, economyVersion:1, multiplierCap:64, ownerId:'fixture', reservedAmount:1280};
  assert.deepEqual(coinDeltas(old,256,0,1),[-1280,640,640]);
  for(const tier of Object.values(TIERS)) for(const opening of [tier.entryMinimum,10000*tier.entryMinimum]) {
    const economy=openEconomy(tier.tierId,'fixture',opening);
    assert.equal(economy.economyVersion,2);
    const balances=economy.openingBalances;
    assert.equal(balances[0],opening);
    assert.ok(balances.slice(1).every(n=>Number.isInteger(n)&&n>=tier.entryMinimum&&n<=tier.botMaximum));
    assert.equal(economy.reservedAmount,Math.min(opening,balances[1]+balances[2]));
    for(const multiplier of [1,8,64,256,1048576]) for(const landlord of [0,1,2]) for(const winner of [0,1,2]) {
      const deltas=coinDeltas(economy,multiplier,landlord,winner);
      assert.equal(deltas.reduce((total,n)=>total+n,0),0);
      assert.ok(Math.abs(deltas[0])<=economy.reservedAmount);
      deltas.forEach((n,i)=>{
        assert.ok(Number.isSafeInteger(n)&&Math.abs(n)<=balances[i]);
        assert.equal(n>0,(i===landlord)===(winner===landlord));
        if(i!==landlord) assert.ok(Math.abs(n)<=tier.baseCoins*multiplier);
      });
    }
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
  await reject(open(p,{economyVersion:2,tierId:'standard',requestId:key()}),'INSUFFICIENT_BEANS');
  assert.equal((await http('wallet',p)).reserved,0);
  await reject(http('rooms/current',p),'ROOM_NOT_FOUND');
  const request={economyVersion:2,tierId:'casual',requestId:key()};
  const [a,b]=await Promise.all([open(p,request),open(p,request)]);
  assert.equal(a.game.gameId,b.game.gameId);
  const balances=a.economy.openingBalances;
  assert.deepEqual(b.economy.openingBalances,balances);
  assert.equal(balances[0],10000);
  assert.equal(a.wallet.balance,10000); assert.equal(a.wallet.reserved,Math.min(10000,balances[1]+balances[2]));
  assert.equal(a.wallet.available,10000-a.wallet.reserved);
  assert.ok(!('forfeitLoss' in a.economy) && !('multiplierCap' in a.economy));
  await reject(http('rooms/current',p,undefined,true),'CLIENT_UPDATE_REQUIRED');
  await reject(http('rooms/'+a.code,p,undefined,true),'CLIENT_UPDATE_REQUIRED');
  await reject(move(p,a,'leave',{},true),'CLIENT_UPDATE_REQUIRED');
  await reject(http('rooms/quick',p,{},true),'CLIENT_UPDATE_REQUIRED');
  const outsider=await player();
  await reject(http('rooms/'+a.code,outsider),'ROOM_NOT_FOUND');
  await reject(http('wallet/claims/relief',p,{requestId:key()}),'RELIEF_NOT_ELIGIBLE');
});

test('a paid hand cannot be forfeited or discarded, even via an old confirmed leave request',async()=>{
  const p=await player(),r=await open(p);
  for(const landlord of [null,0,1]) {
    const game=await fixture(r,{landlord,deadline:Date.now()+60000});
    await reject(move(p,r,'leave',{gameId:game.gameId,version:game.version,confirmLoss:10000,requestId:key()}),'GAME_IN_PROGRESS');
    const current=await http('rooms/current',p);
    assert.equal(current.game.gameId,game.gameId);
    assert.equal(current.wallet.reserved,r.wallet.reserved);
    assert.equal(current.wallet.balance,10000);
    assert.deepEqual(current.economy.openingBalances,r.economy.openingBalances);
  }
  assert.equal((await http('rooms/history?mode=quick',p)).summary.total,0);
  assert.ok(!(await http('wallet/entries',p)).items.some((e:Json)=>e.kind==='forfeit'));
});

test('a daily grant during a hand cannot raise the cap, and rematches use the new wallet balance',async()=>{
  const p=await player();
  await db().query('UPDATE wallets SET balance=2000 WHERE user_id=$1',[p.user.id]);
  const room=await open(p);
  await http('wallet/claims/daily',p,{requestId:key()});
  await fixture(room,{phase:'settled',landlord:0,winner:1,highBid:1,multiplier:128,scores:[-256,128,128],deadline:0});
  const result=await http('rooms/current',p);
  assert.deepEqual(result.economy.settlement.deltas,[-2000,1000,1000]);
  assert.equal(result.wallet.balance,2000);
  assert.equal(result.wallet.reserved,0);
  const next=await move(p,result,'next',{gameId:result.game.gameId,version:result.game.version,economyVersion:2,tierId:'casual',requestId:key()});
  assert.equal(next.economy.openingBalances[0],2000);
});

test('legacy snapshots settle under their stored cap and release the original reservation',async()=>{
  const p=await player(),room=await open(p);
  const config={economyVersion:1,tierId:'casual',name:'休闲场',baseCoins:10,entryMinimum:2000,ownerId:p.user.id,reservedAmount:1280,multiplierCap:64};
  await db().query('UPDATE wallets SET reserved=1280 WHERE user_id=$1',[p.user.id]);
  await db().query('UPDATE coin_games SET config=$1,reserved=1280 WHERE game_id=$2',[config,room.game.gameId]);
  await db().query("UPDATE rooms SET game=game || $1::jsonb WHERE id=$2",[{economy:config,phase:'settled',landlord:0,winner:0,multiplier:256,scores:[512,-256,-256]},room.roomId]);
  const result=await http('rooms/current',p);
  assert.equal(result.wallet.balance,11280); assert.equal(result.wallet.reserved,0);
  assert.equal(result.economy.settlement.effectiveMultiplier,64);
});

test('last play settles capped coins with the board, replayed next opens exactly one new deal',async()=>{
  const p=await player(), r=await open(p);
  const game=await fixture(r,{phase:'play',landlord:0,turn:0,hands:[['3H'],['4D'],['5C']],plays:[1,1,1],
    highBid:1,multiplier:256,target:null,deadline:Date.now()+60000});
  const settled=await move(p,r,'play',{gameId:game.gameId,version:game.version,cards:['3H']});
  assert.equal(settled.game.phase,'settled'); assert.equal(settled.game.scores[0],512);
  const [_,aStart,bStart]=r.economy.openingBalances;
  const gain=Math.min(2560,aStart)+Math.min(2560,bStart);
  assert.deepEqual(settled.economy.settlement.deltas,[gain,-Math.min(2560,aStart),-Math.min(2560,bStart)]);
  assert.equal(settled.economy.settlement.delta,gain); assert.equal(settled.wallet.balance,10000+gain); assert.equal(settled.wallet.reserved,0);
  await app.get(RoomsService).realtime(r.roomId); await http('rooms/current',p);
  assert.equal((await http('wallet',p)).balance,10000+gain);
  const body={gameId:game.gameId,version:settled.game.version,economyVersion:2,tierId:'casual',requestId:key()};
  const [a,b]=await Promise.all([move(p,r,'next',body),move(p,r,'next',body)]);
  assert.equal(a.game.gameId,b.game.gameId); assert.notEqual(a.game.gameId,game.gameId);
  assert.equal((await http('wallet',p)).reserved,a.economy.reservedAmount);
  assert.equal(a.economy.openingBalances[0],10000+gain);
  assert.equal((await http('wallet/entries',p)).items.filter((e:Json)=>e.kind==='normal').length,1);
  const history=await http('rooms/history?mode=quick',p);
  assert.equal(history.summary.total,1); assert.equal(history.summary.coinGames,1);
  assert.equal(history.summary.score,512); assert.equal(history.summary.beans,gain);
  assert.equal(history.records[0].gameId,game.gameId);
  assert.equal(history.records[0].economy.multiplier,256);
  assert.equal(history.records[0].economy.reason,'normal');
  assert.equal(history.records[0].economy.delta,gain);
  assert.equal(history.records[0].economy.balanceAfter,10000+gain);
  assert.deepEqual(history.records[0].economy.deltas,settled.economy.settlement.deltas);
  assert.deepEqual(history.records[0].economy.openingBalances,r.economy.openingBalances);

});

test('natural completion permits a pending leave, sweeper settles unseen deals and voids proven orphan rooms',async()=>{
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
  await reject(move(p,r,'next',{gameId:result.game.gameId,version:result.game.version,economyVersion:2,tierId:'casual',requestId:key()}),'INSUFFICIENT_BEANS');
  assert.equal((await http('rooms/current',p)).game.gameId,result.game.gameId);
  assert.equal((await http('wallet',p)).reserved,0);
  const q=await player(), id=key();
  const actions=await Promise.allSettled([http('wallet/claims/daily',q,{requestId:id}),open(q,{economyVersion:2,tierId:'casual',requestId:id})]);
  assert.equal(actions.filter(x=>x.status==='fulfilled').length,1);
  assert.equal((actions.find(x=>x.status==='rejected') as PromiseRejectedResult).reason.message,'REQUEST_CONFLICT');
});

test('standard games retain opening amounts and settle an uncapped high multiple for a human farmer',async()=>{
  const p=await player();
  await db().query('UPDATE wallets SET balance=20000 WHERE user_id=$1',[p.user.id]);
  const r=await open(p,{economyVersion:2,tierId:'standard',requestId:key(),openingBalances:[1,1,1]});
  const balances=r.economy.openingBalances;
  assert.equal(balances[0],20000);
  assert.ok(balances.slice(1).every((n:number)=>n>=20000&&n<=200000));
  assert.equal(r.wallet.reserved,20000);
  await fixture(r,{phase:'settled',landlord:2,winner:2,multiplier:128,highBid:1,scores:[-128,-128,256],deadline:0});
  const result=await http('rooms/current',p);
  const total=Math.min(balances[2],25600);
  assert.deepEqual(result.economy.settlement.deltas,[-Math.ceil(total/2),-Math.floor(total/2),total]);
  assert.equal(result.wallet.balance,20000-Math.ceil(total/2));
  assert.equal(result.economy.effectiveMultiplier,128);
  assert.equal(result.wallet.reserved,0);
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
  const ws=new WebSocket(url.replace('http:','ws:')+'/v1/live',{headers:{Authorization:'Bearer '+p.token,'X-Rongxia-Economy':'2'}});
  const queue:Json[]=[],listeners=new Set<()=>void>();
  ws.on('error',()=>{});ws.on('message',data=>{queue.push(JSON.parse(data.toString()));for(const listener of listeners)listener();});
  function next(predicate:(f:Json)=>boolean):Promise<Json>{return new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>{listeners.delete(check);reject(new Error('wallet WS timeout'));},5000);
    function check(){const index=queue.findIndex(predicate);if(index>=0){clearTimeout(timer);listeners.delete(check);resolve(queue.splice(index,1)[0]);}}
    listeners.add(check);check();
  });}
  try {
    await next(f=>f.type==='ready');
    ws.send(JSON.stringify({id:'bean_open',action:'quick',body:{economyVersion:2,tierId:'casual',requestId:key()}}));
    const response=await next(f=>f.id==='bean_open');assert.equal(response.error,undefined);
    const r=response.room;rooms.add(r.roomId);assert.equal(r.wallet.reserved,r.economy.reservedAmount);
    ws.send(JSON.stringify({id:'no_surrender',action:'leave',roomId:r.roomId,
      body:{gameId:r.game.gameId,version:r.game.version,requestId:key(),confirmLoss:r.wallet.reserved}}));
    assert.equal((await next(f=>f.id==='no_surrender')).error,'GAME_IN_PROGRESS');
    await http('wallet/claims/daily',p,{requestId:key()});
    const pushed=await next(f=>f.type==='wallet'&&f.wallet.balance===12000);assert.equal(pushed.wallet.reserved,r.wallet.reserved);
    ws.terminate();
    await app.close();app=await createApp();await app.listen(0,'127.0.0.1');url=await app.getUrl();
    const resumed=await http('rooms/current',p);assert.equal(resumed.game.gameId,r.game.gameId);
    assert.equal(resumed.wallet.balance,12000);assert.equal(resumed.wallet.reserved,r.wallet.reserved);
    assert.deepEqual(resumed.economy.openingBalances,r.economy.openingBalances);
  } finally {ws.terminate();}
});
