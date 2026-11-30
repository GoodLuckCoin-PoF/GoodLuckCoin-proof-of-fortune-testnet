import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Address} from '@ton/core';
import {gasRecovery} from './stage27-gas-recovery.mjs';
import {advanceRefundAudit} from './stage27-auto-refunds.mjs';
import {saveCloudBackup,loadCloudBackup} from '../src/stage27-cloud-backup.mjs';
test('Gas Pool recovery is explicit, member-only and state-specific',()=>{
 const p={state:0,balance:0n,due:0n,count:1,member:true,finalized:false};
 assert.equal(gasRecovery(p).action,28);
 assert.equal(gasRecovery({...p,member:false}).action,null);
 assert.equal(gasRecovery({...p,balance:3n*1000000000n}).action,null);
 assert.equal(gasRecovery({...p,state:1,finalized:true}).action,29);
 assert.equal(gasRecovery({...p,state:2,finalized:true,due:2n*1000000000n}).value,2310000000n);
 assert.equal(gasRecovery({...p,state:3,finalized:true}).action,null);
});
test('Zero refund is terminal without an invented credit, incomplete round does not scan history',async()=>{
 const rpc={transactions:()=>assert.fail('no lookup needed')};
 const p={registry:Address.parse('0:'+'a'.repeat(64)),owners:new Set(),pool:{state:1,refund:0n,due:0n}};
 const before=await advanceRefundAudit(rpc,p);assert.equal(before.status,'settlement-pending');
 const after=await advanceRefundAudit(rpc,{...p,pool:{...p.pool,state:3}},before);
 assert.equal(after.status,'confirmed');assert.equal(after.credited,'0');assert.deepEqual(after.transfers,{});
});
test('Telegram backup encrypted, scoped to exact public key, wrong password rejected, no secret stored',async()=>{
 const items=new Map(),api={getItem:(k,cb)=>cb(null,items.get(k)||''),setItem:(k,v,cb)=>{items.set(k,v);cb(null,true)}};
 const scope={vault:'0:'+'a'.repeat(64),owner:'0:'+'b'.repeat(64),round:33,publicKey:'d'.repeat(64)},secret='c'.repeat(64),password='a unique and long password!';
 const blob=await saveCloudBackup(api,scope,secret,password);
 assert.ok(!blob.includes(secret));assert.equal(await loadCloudBackup(api,scope,password),secret);
 await assert.rejects(loadCloudBackup(api,scope,'wrong password here'));
 await assert.rejects(loadCloudBackup(api,{...scope,publicKey:'e'.repeat(64)},password));
 await assert.rejects(saveCloudBackup(api,scope,'f'.repeat(64),password));
 assert.equal(items.size,1);
});
