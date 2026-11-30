import test from 'node:test';
import assert from 'node:assert/strict';
import {admissionConfirmed,signatureConfirmed,signingSlot,actionBlockReason,vrfBlockReason} from '../src/round-actions.mjs';
import {actionFees} from './stage27-action-state.mjs';
const owner='owner',vault='vault',intent={round:123,pk:'456'};
const s={owner,vault,round:{id:123,phase:0,end:900},profile:{active:123,pending:'0'},member:{pk:'456',accepted:false},attempt:{stage:2,deployed:true}};
test('exact canonical admission unblocks the next action even if wallet receipt remains pending',()=>{
 assert.equal(admissionConfirmed(intent,s,owner,vault),true);
 assert.equal(admissionConfirmed(intent,{...s,profile:{active:123,pending:'17'}},owner,vault),true);
 for(const changed of [{stale:true},{owner:'other'},{vault:'other'},{round:{id:124}},{profile:{active:124,pending:'0'}},{member:{pk:'999'}}])assert.equal(admissionConfirmed(intent,{...s,...changed},owner,vault),false);
 assert.equal(admissionConfirmed(undefined,s,owner,vault),false);
});
test('VRF ready at stage 2, explicit disabled reasons, no duplicate submission and strict deadline',()=>{
 const ctx={owner,vault,s,seenAt:800000,now:801,busy:false,pending:false,journalError:'',journalOwner:owner,networkErr:''};
 const gate=overrides=>actionBlockReason({...ctx,...overrides});
 const vrf=(overrides={})=>vrfBlockReason({base:gate({}),r:s.round,m:s.member,a:s.attempt,now:801,keyStatus:'',...overrides});
 assert.equal(vrf(),'');
 assert.equal(vrf({base:gate({pending:true})}),'pending');
 assert.equal(vrf({base:gate({busy:true})}),'busy');
 assert.equal(vrf({base:gate({s:{...s,stale:true}})}),'freshness');
 assert.equal(vrf({base:gate({seenAt:700000})}),'freshness');
 assert.equal(vrf({now:900}),'deadline');
 assert.equal(vrf({keyStatus:'key'}),'key');
 assert.equal(vrf({m:{...s.member,accepted:true}}),'stage');
 assert.equal(vrf({a:{stage:3,deployed:true}}),'stage');
});
test('action fees follow exact contract tiers',()=>{
 assert.deepEqual(actionFees(99),{count:99,verification:100000000n,entry:50000000n,protocol:10000000n,minimum:10000000000n});
 assert.deepEqual(actionFees(100,0n),{count:100,verification:0n,entry:55000000n,protocol:11000000n,minimum:11000000000n});
});

test('block signing unlocks only for the exact signed manifest and winning signer',()=>{
 const sig={round:123,target:'registry',group:0,manifest:'871'};
 const signed={...s,round:{...s.round,address:'registry'},group:{index:0,status:2,winner:'42',signed:'871'}};
 assert.equal(signatureConfirmed(sig,signed,owner,vault,'42'),true);
 assert.equal(signatureConfirmed(sig,{...signed,group:{...signed.group,signed:'872'}},owner,vault,'42'),false);
 assert.equal(signatureConfirmed(sig,signed,owner,vault,'43'),false);
 assert.equal(signatureConfirmed(sig,{...signed,stale:true},owner,vault,'42'),false);
});

test('fixed signing windows expire or advance exactly at boundary',()=>{
 const g={status:1,cursor:0,deadline:1120,order:['a','b'],expected:'11',expectedByCursor:['11','22']};
 assert.equal(signingSlot(g,120,1119).cursor,0);
 assert.equal(signingSlot(g,120,1120).cursor,1);
 assert.equal(signingSlot(g,120,1120).expected,'22');
 assert.equal(signingSlot(g,120,1239).deadline,1240);
 assert.equal(signingSlot(g,120,1240).status,3);
 assert.equal(signingSlot({...g,order:['a']},120,1120).expiredAwaitingSettlement,true);
});
test('funded planner opens small verified group in one operation and excludes extra RPC getters',async()=>{
 const {fundedAction,readRoundRecord}=await import('./stage27-funded-planner.mjs');
 const {Address,beginCell}=await import('@ton/core');
 const registry=new Address(0,Buffer.alloc(32,1)),vault=new Address(0,Buffer.alloc(32,2)),id=123;
 const rec=beginCell().storeBuffer(registry.hash).storeUint(100,32).storeUint(200,32).storeUint(2,16).storeUint(0,16).storeUint(0,2).storeUint(0,64).storeUint(0,32).storeDict(null).storeDict(null).endCell();
 const record=readRoundRecord(rec);assert.equal(record.committed,2);assert.equal(record.launch,0n);
 const snap={summary:{authorized:id,finalized:0}},r={id,phase:2,verifiedCount:1},e={stage:0};
 const reject=()=>{throw Error('unexpected RPC')};
 const rpc={get:reject,account:reject,head:reject};
 assert.equal((await fundedAction(rpc,{},vault,snap,record,{round:r,election:e},1000)).body.beginParse().loadUint(32),32);
 assert.equal((await fundedAction(rpc,{},vault,snap,record,{round:{...r,verifiedCount:4},election:e},1000)).body.beginParse().loadUint(32),6);
});

test('fast reconciliation only releases consumed round-local progress, never financial or cross-account ops',async()=>{
 const {roundProgressWitness,roundProgressReached}=await import('./stage27-funded-planner.mjs');
 const {op}=await import('../src/stage2-sdk.mjs');
 const before={round:{phase:2},election:{stage:0,processed:0,groups:0,epoch:0,next:0}};
 const w=roundProgressWitness(op(32).endCell(),before);
 assert.equal(roundProgressReached(w,before),false);
 assert.equal(roundProgressReached(w,{...before,election:{...before.election,stage:3,epoch:1000}}),true);
 for(const n of [15,18,19,20,22,23,28,0])assert.equal(roundProgressWitness(op(n).endCell(),before),null);
 const ranking={...before,election:{...before.election,stage:1,processed:32}};
 const rank=roundProgressWitness(op(7).endCell(),ranking);
 assert.equal(roundProgressReached(rank,ranking),false);
 assert.equal(roundProgressReached(rank,{...ranking,election:{...ranking.election,processed:64}}),true);
});
