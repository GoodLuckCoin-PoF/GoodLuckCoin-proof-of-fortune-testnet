import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resilientTransport,accountGuard,readEndpoint} from './stage27-rpc-resilience.mjs';
import {priorityQueue} from './stage27-rpc-priority.mjs';
import {admissionOpen,serverClock,clockNow,exportVrfBackup,importVrfBackup} from '../src/stage27-resilience.mjs';
import {vrfPublicKey} from '../src/vrf.mjs';
test('read failover opens cooldown; signed BOC is never sent to backup',async()=>{
 let time=0;const a={url:'primary',key:'a'},b={url:'backup',key:'b'},calls=[];
 const t=resilientTransport(a,b,{clock:()=>time});
 const f=async p=>{calls.push(p);if(p===a)throw Object.assign(Error('down'),{retryable:true});return 'ok'};
 assert.equal(await t('getAddressInformation',f),'ok');
 assert.equal(await t('getTransactions',f),'ok');
 await assert.rejects(t('sendBoc',f));
 assert.deepEqual(calls,[a,b,b,a]);
 time=16000;assert.equal(await t('getAddressInformation',f),'ok');
 assert.deepEqual(calls.slice(-2),[a,b]);
 await assert.rejects(resilientTransport(a,b)('getTransactions',async()=>{throw Error('invalid response')}));
 assert.throws(()=>readEndpoint('http://bad/jsonRPC'));
 assert.throws(()=>readEndpoint('https://a:b@bad/jsonRPC'));
});
test('provider snapshots cannot regress or conflict',()=>{
 const guard=accountGuard(),a={state:'active',lastTx:{lt:'100',hash:'a'}};
 guard('x',a);assert.throws(()=>guard('x',{...a,lastTx:{lt:'99',hash:'b'}}));assert.throws(()=>guard('x',{...a,lastTx:{lt:'100',hash:'b'}}));assert.throws(()=>guard('x',{state:'uninitialized'}));
 guard('x',{...a,lastTx:{lt:'101',hash:'c'}});
});
test('RPC backlog bounded and drains on failure',async()=>{
 const q=priorityQueue({limit:2});let release;const first=q(()=>new Promise(r=>release=r));
 const second=q(()=>{throw Error('network')});const third=q(()=>42);
 await assert.rejects(q(()=>0),/saturated/);release();await first;await assert.rejects(second);assert.equal(await third,42);
});
test('admission margin and monotonic clock ignore device clock jumps',()=>{
 assert.equal(admissionOpen(279,0,300),true);assert.equal(admissionOpen(280,0,300),false);assert.equal(admissionOpen(-1,0,300),false);
 const s=serverClock(1000000,100,100);assert.equal(clockNow(s,1100,999),1001050);assert.equal(clockNow(s,1100,9999999),1001050);
});
test('encrypted VRF backup survives device change; wrong wallet, slot, password and tampering fail',async()=>{
 const a={vault:'0:'+'a'.repeat(64),owner:'0:'+'b'.repeat(64),round:123},secret='c'.repeat(64),pw='strong-password-123';
 const encrypted=await exportVrfBackup(a,secret,pw);assert.ok(!encrypted.includes(secret));assert.notEqual(encrypted,await exportVrfBackup(a,secret,pw));
 const key=await importVrfBackup(a,encrypted,pw);assert.equal(key,secret);assert.deepEqual(vrfPublicKey(Buffer.from(key,'hex')),vrfPublicKey(Buffer.from(secret,'hex')));
 await assert.rejects(importVrfBackup({...a,round:124},encrypted,pw));
 await assert.rejects(importVrfBackup({...a,owner:a.vault},encrypted,pw));
 await assert.rejects(importVrfBackup(a,encrypted,'wrong-password'));
 const j=JSON.parse(encrypted);j.ciphertext=(j.ciphertext[0]==='0'?'1':'0')+j.ciphertext.slice(1);await assert.rejects(importVrfBackup(a,JSON.stringify(j),pw));
});
test('queue under 500 requests rejects overload without starting parallel RPCs',async()=>{
 const q=priorityQueue({limit:64});let active=0,peak=0,processed=0;
 const requests=Array.from({length:500},(_,i)=>q(async()=>{
  active++;peak=Math.max(peak,active);await Promise.resolve();processed++;active--;return i;
 },i%4));
 const results=await Promise.allSettled(requests);
 assert.equal(peak,1);assert.equal(processed,65);assert.equal(results.filter(r=>r.status==='rejected').length,435);
 assert.equal(await q(()=>99),99);
});
import {Address,beginCell} from '@ton/core';
import {keyPairFromSeed} from '@ton/crypto';
import {poolEnvelope} from './stage26-pool-sender.mjs';
import {isRefundBatch} from './stage27-refund-audit.mjs';
test('audit recognizes exact signed pool refund kind and public refund opcode only',()=>{
 const registry=Address.parseRaw('0:'+'1'.repeat(64)),keys=keyPairFromSeed(Buffer.alloc(32,1));
 for(let kind=0;kind<=5;kind++){
  const e=poolEnvelope({registry,round:12,nonce:0,now:100,kind,body:beginCell().storeUint(0,32).endCell(),secretKey:keys.secretKey});
  assert.equal(isRefundBatch(e.message),kind===4);
 }
 assert.equal(isRefundBatch({info:{type:'internal'},body:beginCell().storeUint(30,32).endCell()}),true);
 assert.equal(isRefundBatch({info:{type:'internal'},body:beginCell().storeUint(29,32).endCell()}),false);
});
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {writeAtomic} from '../scripts/keeper-control.mjs';
import {reconciliationDecision} from './stage26-recovery.mjs';
test('persisted signed journal can restart without a new BOC and consumed unconfirmed nonce stays locked',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'glc-journal-test-'));
 try{
  const entry={kind:'pool',nonce:7,expiration:100,bodyHash:'a'.repeat(64),boc:'signed-original'};
  await writeAtomic(dir,'pending.json',entry);
  const rebooted=JSON.parse(await readFile(join(dir,'pending.json'),'utf8'));
  assert.deepEqual(rebooted,entry);
  assert.equal(reconciliationDecision(rebooted,{status:'pending',now:95,nonce:7}),'rebroadcast');
  assert.equal(reconciliationDecision(rebooted,{status:'pending',now:300,nonce:8}),'reconciliation-required');
  assert.equal(reconciliationDecision(rebooted,{status:'pending',now:300,nonce:7}),'expired-unconsumed');
 }finally{await rm(dir,{recursive:true,force:true});}
});
