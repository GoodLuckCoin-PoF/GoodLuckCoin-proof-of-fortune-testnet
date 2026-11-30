import test from 'node:test';
import assert from 'node:assert/strict';
import {beginCell,Address} from '@ton/core';
import {verificationIntent,verificationConfirmed,validVerificationIntent} from '../src/verification-sync.mjs';
import {stateFreshness,receiptCache,preserveRound} from './stage27-ui-sync.mjs';
import {actionBlockReason,admissionConfirmed} from '../src/round-actions.mjs';
const owner='0:'+'12'.repeat(32),vault='0:'+'34'.repeat(32),fee='100000000';
const now=1795959000,body=beginCell().storeUint(5,32).storeUint(0,32).storeUint(BigInt(fee),64).endCell();
const intent=verificationIntent({address:Address.parse(vault).toString(),body},vault,{expiry:0},now);
const check={target:vault,payload:body.hash().toString('hex'),hash:'45'.repeat(32)};
const journal={validUntil:now+120,verification:intent,check:null};
const state={network:'testnet',owner,vault,profile:{expiry:now+3+30*86400,banned:false},config:{verificationFee:fee},profileSnapshotAt:(now+5)*1000,snapshotAt:(now+5)*1000,profileFresh:true,stale:false};
const confirmed=(j=journal,s=state,n=now+5,seen=state.snapshotAt)=>verificationConfirmed(j,s,owner,vault,n,seen);
test('verification uses exact canonical profile even without wallet callback or round state',()=>{
 assert.ok(validVerificationIntent(intent));assert.ok(confirmed());
 assert.ok(confirmed(journal,{...state,stale:true,incomplete:true}));
 assert.ok(confirmed(journal,{...state,config:{verificationFee:'200000000'}}));
});
test('legacy confirmed verification journal recovers without payment',()=>{
 assert.ok(confirmed({validUntil:now+120,check}));
 assert.equal(confirmed({validUntil:now+120,check:{...check,payload:'00'.repeat(32)}}),false);
 assert.equal(confirmed({validUntil:now+120,check:{...check,target:owner}}),false);
});
test('no unlock from cached, unrelated, wrong owner, expired or previously applied verification',()=>{
 for(const s of [{...state,owner:vault},{...state,vault:owner},{...state,network:'mainnet'},{...state,profile:{...state.profile,banned:true}},{...state,profile:{expiry:now-100+30*86400}},{...state,stale:true,profileFresh:false},{...state,profileSnapshotAt:now*1000-31000}]) assert.equal(confirmed(journal,s),false);
 assert.equal(confirmed(journal,state,now+5,0),false);
 assert.equal(confirmed({...journal,verification:{...intent,previousExpiry:state.profile.expiry}}),false);
 assert.equal(confirmed(journal,{...state,profile:{expiry:now+121+30*86400}}),false);
 assert.equal(verificationIntent({address:owner,body},vault,{expiry:0},now),null);
 assert.equal(verificationIntent({address:vault,body:beginCell().storeUint(6,32).endCell()},vault,{expiry:0},now),null);
});
test('fresh profile and partial round are separately tracked; payment stays blocked on partial or stale state',()=>{
 const nowMs=state.snapshotAt;
 assert.deepEqual(stateFreshness(state,nowMs),{profileFresh:true,roundFresh:false,attemptFresh:false,stale:false});
 assert.deepEqual(stateFreshness({...state,incomplete:true},nowMs),{profileFresh:true,roundFresh:false,attemptFresh:false,stale:true});
 assert.deepEqual(stateFreshness(state,nowMs+30001),{profileFresh:false,roundFresh:false,attemptFresh:false,stale:true});
 const args={owner,vault,busy:false,pending:false,journalOwner:owner,s:state,now:now+5,seenAt:nowMs,networkErr:''};
 assert.equal(actionBlockReason(args),'');
 assert.equal(actionBlockReason({...args,pending:true}),'pending');
 assert.equal(actionBlockReason({...args,s:{...state,stale:true}}),'freshness');
 assert.equal(actionBlockReason({...args,now:now+36}),'freshness');
});
test('exact receipt coalesces repeated calls, caches only terminal evidence and isolates different journals',async()=>{
 let t=0,calls=0,release;const read=receiptCache({clock:()=>t,ttl:10});
 const a=read('a',()=>{calls++;return new Promise(resolve=>{release=resolve})});
 const b=read('a',()=>{throw Error('duplicate')});
 const other=read('b',()=>({status:'pending'}));
 await Promise.resolve();release({status:'confirmed',confirmedAt:123});assert.deepEqual(await a,await b);assert.equal((await other).status,'pending');
 assert.equal((await read('a',()=>{throw Error('cache miss')})).confirmedAt,123);
 assert.equal(calls,1);t=11;
 assert.equal((await read('a',()=>({status:'pending'}))).status,'pending');
 assert.equal((await read('a',()=>({status:'failed'}))).status,'failed');
});

test('partial profile never removes canonical active round or refreshes its timestamp',()=>{
 const chain={authorized:100,finalized:99},prev={...state,chain,round:{id:100},fees:{entry:'1'},member:{pk:'1'},attempt:{stage:2},group:{index:0},roundSnapshotAt:now*1000};
 const partial={...state,chain,incomplete:true,round:null};
 const merged=preserveRound(prev,partial);
 assert.equal(merged.round.id,100);assert.equal(merged.attempt.stage,2);
 assert.equal(merged.roundSnapshotAt,prev.roundSnapshotAt);
 assert.equal(stateFreshness(merged,now*1000+5000).roundFresh,true);
 assert.equal(stateFreshness(merged,now*1000+31000).roundFresh,false);
 assert.equal(preserveRound(prev,{...partial,chain:{authorized:101,finalized:100}}).round,null);
 assert.equal(preserveRound(prev,{...partial,owner:vault}).round,null);
});
test('VRF and signing use fresh canonical round separately from stale profile but never bypass journal or deadline',()=>{
 const s={...state,stale:true,incomplete:true,roundFresh:true,chain:{authorized:100,finalized:99},round:{id:100},roundSnapshotAt:now*1000};
 const args={owner,vault,busy:false,pending:false,journalOwner:owner,s,now:now+5,seenAt:0,networkErr:'RPC',scope:'round'};
 assert.equal(actionBlockReason(args),'');
 assert.equal(actionBlockReason({...args,scope:undefined}),'freshness');
 assert.equal(actionBlockReason({...args,pending:true}),'pending');
 assert.equal(actionBlockReason({...args,now:now+31}),'freshness');
 assert.equal(actionBlockReason({...args,s:{...s,chain:{authorized:100,finalized:100}}}),'freshness');
 assert.equal(actionBlockReason({...args,s:{...s,roundFresh:false}}),'freshness');
});

import {sharedReader} from './stage25-read.mjs';
test('RPC cache rejects older account LT without replacing valid observation',async()=>{
 let t=1000,lt='20';const address={toRawString:()=>owner};
 const r=sharedReader({account:async()=>({state:'active',lastTx:{lt}})},{clock:()=>t,ttl:3000});
 assert.equal((await r.account(address)).observedAt,1000);
 t=2000;assert.equal((await r.account(address)).observedAt,1000);
 t=5000;lt='19';await assert.rejects(r.account(address),/regressed/);
 lt='21';assert.equal((await r.account(address)).observedAt,5000);
});

import {priorityQueue} from './stage27-rpc-priority.mjs';
test('current state RPC has priority over history, with bounded starvation and no concurrent requests',async()=>{
 const run=priorityQueue({burst:2}),order=[];let end;
 const first=run(()=>new Promise(resolve=>{end=resolve}));
 const low=run(()=>order.push('history'),0);
 const h=[1,2,3].map(i=>run(()=>order.push('state'+i),10));
 await Promise.resolve();end();await Promise.all([first,low,...h]);
 assert.deepEqual(order,['state1','state2','history','state3']);
});
test('registered member unlocks before optional Attempt read; VRF still requires fresh Attempt',()=>{
 const s={...state,stale:true,profileFresh:true,roundFresh:true,chain:{authorized:100,finalized:99},round:{id:100},roundSnapshotAt:now*1000,profile:{active:100},member:{pk:'22'},attempt:{stage:2},attemptSnapshotAt:now*1000};
 const args={owner,vault,busy:false,pending:false,journalOwner:owner,s,now:now+5,seenAt:0,networkErr:'RPC',scope:'vrf'};
 assert.equal(actionBlockReason(args),'freshness');
 assert.equal(actionBlockReason({...args,s:{...s,attemptFresh:true}}),'');
 assert.equal(actionBlockReason({...args,s:{...s,attemptFresh:true,attemptSnapshotAt:now*1000-31000}}),'freshness');
 assert.equal(admissionConfirmed({round:100,pk:'22'},s,owner,vault),true);
 assert.equal(admissionConfirmed({round:100,pk:'33'},s,owner,vault),false);
});
