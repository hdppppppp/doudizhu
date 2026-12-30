import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveSession, liveError, liveTip } from '../client/assets/Live.ts';
import { amount, settlementRows } from '../client/assets/TablePresentation.ts';

function table() {
  return {code:'012345',quick:true,mySeat:0,seats:[{computer:false,username:'我'},{computer:true,username:null},{computer:true,username:null}],
    game:{gameId:'coins',version:40,phase:'settled',rulesVersion:3,turn:-1,landlord:0,winner:0,highBid:1,multiplier:256,
      bids:[1,0,0],kitty:[],hand:[],counts:[0,2,3],hint:[],target:null,deal:1,spring:null,scores:[512,-256,-256],events:[],serverTime:1000,deadline:0},
    economy:{economyVersion:1,tierId:'casual',name:'休闲场',baseCoins:10,multiplierCap:64,reservedAmount:1280,lockedAmount:0,
      effectiveMultiplier:64,forfeitLoss:0,settlement:{settlementId:'coins',reason:'normal',delta:1280,balanceAfter:11280}},
    wallet:{balance:11280,reserved:0,available:11280,version:3}};
}

test('coin settlement uses the confirmed capped amount and free modes retain rule points',()=>{
  const paid=table();
  assert.equal(liveTip(paid),'地主胜  ·  金豆 +1280');
  assert.equal(liveTip(paid,640),'地主胜  ·  金豆 +640');
  assert.equal(liveTip({...paid,economy:undefined}),'地主胜  ·  本局 +512 分');
});

test('settlement rows put the current seat first and use the confirmed coin delta at the cap', () => {
  const paid = table();
  assert.deepEqual(settlementRows(paid).map(r => [r.seat, r.multiplier, r.delta]),
    [[0, 128, 1280], [2, 64, -640], [1, 64, -640]]);
  const farmer = { ...paid, mySeat: 2, economy: { ...paid.economy, settlement: { ...paid.economy.settlement, delta: -640 } } };
  assert.deepEqual(settlementRows(farmer).map(r => [r.seat, r.delta]), [[2, -640], [1, -640], [0, 1280]]);
  const confirmed = { ...paid, economy: { ...paid.economy, settlement: { ...paid.economy.settlement, delta: 0 } } };
  assert.equal(settlementRows(confirmed)[0].delta, 0);
  assert.deepEqual(settlementRows({ ...paid, economy: undefined }).map(r => r.delta), [512, -256, -256]);
  assert.equal(amount(12000), '12,000');
  assert.equal(amount(-1280, true), '−1,280');
  assert.equal(amount(640, true), '+640');
});

test('wallet-only updates replace the wallet without replaying the settled hand',()=>{
  const live=new LiveSession(true), first=table();
  live.accept(first,1000);
  const fresh={...first,wallet:{...first.wallet,balance:13280,version:4}};
  assert.equal(live.accept(fresh,1500),null);
  assert.equal(live.table.wallet.balance,13280);
  assert.equal(live.table.economy.settlement.balanceAfter,11280);
});

test('insufficient coins preserve the result and return path; active paid hands allow only temporary leave',()=>{
  const live=new LiveSession(true);live.accept(table(),1000);
  assert.ok(live.command('next'));
  live.finishRequest({action:'next',error:'INSUFFICIENT_BEANS'},1100);
  assert.equal(live.canInteract(true),true);
  assert.equal(live.table.game.phase,'settled');
  assert.match(liveError('INSUFFICIENT_BEANS'),/补给/);
  assert.ok(live.command('leave'));
  const current = new LiveSession(true), active = table();
  active.game.phase = 'play';
  delete active.economy.settlement;
  current.accept(active,1200);
  assert.equal(current.command('leave'),null);
  assert.equal(current.sending,false);
  assert.equal(current.canInteract(true),true);
});

test('balance settlement keeps the true multiplier, two unequal payments and individual flags',()=>{
  const paid=table();
  paid.game.multiplier=400;
  paid.game.winner=1;
  paid.game.scores=[-800,400,400];
  paid.economy={economyVersion:2,baseCoins:10,effectiveMultiplier:400,openingBalances:[5000,2000,8000],
    settlement:{delta:-5000,deltas:[-5000,2000,3000],balanceAfter:0}};
  assert.deepEqual(settlementRows(paid).map(r=>[r.seat,r.multiplier,r.delta,r.capped,r.bankrupt]),
    [[0,400,-5000,false,true],[2,400,3000,false,false],[1,400,2000,true,false]]);
  paid.mySeat=1;
  paid.economy.settlement.delta=2000;
  assert.deepEqual(settlementRows(paid).map(r=>r.delta),[2000,-5000,3000]);
});
