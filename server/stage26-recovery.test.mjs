import test from 'node:test';
import assert from 'node:assert/strict';
import {reconciliationDecision,canDispatch} from './stage26-recovery.mjs';
import {op} from '../src/stage2-sdk.mjs';
test('journal retries identical BOC only, expires unconsumed nonce, consumed nonce without receipt requires review',()=>{
 const p={kind:'pool',nonce:7,expiration:1000};
 assert.equal(reconciliationDecision(p,{status:'pending',now:999,nonce:7}),'rebroadcast');
 assert.equal(reconciliationDecision(p,{status:'pending',now:1100,nonce:7}),'wait');
 assert.equal(reconciliationDecision(p,{status:'pending',now:1181,nonce:7}),'expired-unconsumed');
 assert.equal(reconciliationDecision(p,{status:'pending',now:1181,nonce:8}),'reconciliation-required');
 assert.equal(reconciliationDecision(p,{status:'confirmed',now:999,nonce:8}),'confirmed');
 const q={kind:'payout',expiration:1000};
 assert.equal(reconciliationDecision(q,{status:'pending',now:999,queryPending:false}),'resolved-by-state');
 assert.equal(reconciliationDecision(q,{status:'pending',now:1181,queryPending:true}),'expired-query-still-pending');
});
test('dispatch availability depends on balance, not cumulative gross; frozen refunds are reserved',()=>{
 const p={count:1,used:10000000000n,total:2500000000n,balance:300000000n,due:200000000n};
 assert.equal(canDispatch(p,{kind:2,body:op(18).storeUint(100,32).endCell()}),true);
 assert.equal(canDispatch({...p,balance:180000000n},{kind:2,body:op(18).storeUint(100,32).endCell()}),false);
 assert.equal(canDispatch(p,{kind:4}),true);
 assert.equal(canDispatch({...p,balance:250000000n},{kind:4}),false);
});

test('archive gas cannot spend a frozen refund and is allowed only after completed payout',()=>{
 const p={state:3,count:2,due:0n,balance:70000000n};
 assert.equal(canDispatch(p,{kind:5}),true);
 assert.equal(canDispatch({...p,state:2,due:10000000n},{kind:5}),false);
 assert.equal(canDispatch({...p,balance:19999999n},{kind:5}),false);
});

test('separate maintenance queues do not read or block on the other kind of job',async()=>{
 const {createMaintenancePlanner}=await import('./stage25-maintenance.mjs');
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const {tmpdir}=await import('node:os');const {join}=await import('node:path');
 const dir=await mkdtemp(join(tmpdir(),'glc27-queues-'));
 try{
  const archive=join(dir,'a-'+'1'.repeat(64)+'.json');await writeFile(archive,'invalid archive');
  const rpc={account:()=>{throw Error('other queue must not be read');}};
  assert.equal(await createMaintenancePlanner({dir,rpc,kind:'payout'})(),null);
  await rm(archive);await writeFile(join(dir,'p-123.json'),'invalid payout');
  assert.equal(await createMaintenancePlanner({dir,rpc,kind:'archive'})(),null);
 }finally{await rm(dir,{recursive:true,force:true});}
});
