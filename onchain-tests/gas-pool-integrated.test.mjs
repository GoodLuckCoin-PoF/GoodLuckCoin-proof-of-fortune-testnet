import {exportBlock,verifyArchive} from '../server/stage2-archive.mjs';
import {ed25519} from '@noble/curves/ed25519.js';
import {advanceRefundAudit} from '../server/stage27-auto-refunds.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {Blockchain} from '@ton/sandbox';
import {beginCell,contractAddress,toNano,Dictionary} from '@ton/core';
import {keyPairFromSeed} from '@ton/crypto';
import {op,vaultInit,roundInit,attemptInit,addrKey} from '../src/stage2-sdk.mjs';
import {vrfPublicKey,vrfProve} from '../src/vrf.mjs';
import {actionGroup,actionFees} from '../server/stage27-action-state.mjs';
import {decodeRoundCell} from '../server/stage2-history.mjs';
import {dict16,readFees} from '../src/stage2-sdk.mjs';
import {poolEnvelope,payoutEnvelope} from '../server/stage26-pool-sender.mjs';
const keys=keyPairFromSeed(Buffer.alloc(32,19));
const art={...JSON.parse(readFileSync('public/stage2-contracts.json')),operatorPublicKey:keys.publicKey.toString('hex')};
const U=1000000000n,round=1500001,start=round*1200,end=start+900;
const h=(seq,byte)=>({workchain:-1,shard:-9223372036854775808n,seqno:seq,rootHash:Buffer.alloc(32,byte),fileHash:Buffer.alloc(32,byte)});
for(const both of [false,true])test('canonical pool: two funded members, '+(both?'both':'one')+' real VRF, signed block, settlement, refunds BEFORE archive and later direct archive; no operator wallet',async()=>{
 const b=await Blockchain.create();b.now=start;
 const admin=await b.treasury('admin'),master=await b.treasury('master'),jet=await b.treasury('jet'),one=await b.treasury('one'),two=await b.treasury('two');
 b.prevBlocks={lastMcBlocks:[h(100,1)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(100,1)]};
 const vi=vaultInit(art,admin.address,master.address),vault=contractAddress(0,vi),ri=roundInit(art,vault,round,0n),registry=contractAddress(0,ri);
 const send=async(w,to,body,value='0.5',init)=>{const r=await w.send({to,value:toNano(value),body:body.endCell(),init});const tx=r.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(to));assert.equal(tx.description.computePhase.exitCode,0);return r;};
 const get=async(a,n,args=[]) => (await b.runGetMethod(a,n,args)).stackReader;
 const pool=async()=>{const s=await get(registry,'get_gas_pool');return Array.from({length:6},()=>s.readBigNumber());};
 await send(admin,vault,op(1).storeAddress(jet.address),'0.5',vi);
 assert.equal((await get(vault,'get_pool_contribution')).readBigNumber(),2500000000n);
 assert.equal((await get(vault,'get_expected_round',[{type:'int',value:BigInt(round)}])).readBigNumber(),addrKey(registry));
 await send(jet,vault,op(0x7362d09c).storeUint(1,64).storeCoins(100n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32));
 const pk=Buffer.from(vrfPublicKey(Buffer.alloc(32,7))),pk2=Buffer.from(vrfPublicKey(Buffer.alloc(32,8)));
 for(const [i,w,pub] of [[0,one,pk],[1,two,pk2]]){
  await send(w,vault,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15');
  await send(w,vault,op(i?6:24).storeUint(round,32).storeBuffer(pub).storeUint(50000000n,64).storeUint(10000000n,120),i?'2.77':'2.95');
 }
 assert.equal((await pool())[2],5n*U);
 assert.deepEqual(actionFees(2),readFees(await get(vault,'get_round_fees',[{type:'int',value:BigInt(round)}])));
 const dispatch=async(body,kind=0,owner=0n)=>{
  const seq=Number((await pool())[0]);const e=poolEnvelope({registry,round,nonce:seq,now:b.now,kind,owner,body:body.endCell(),secretKey:keys.secretKey});
  const res=await b.sendMessage(e.message);
  assert.equal((await pool())[0],BigInt(seq+1));
  for(const tx of res.transactions){
   if(tx.description.computePhase?.type==='vm')assert.equal(tx.description.computePhase.exitCode,0,'op '+body.endCell().beginParse().loadUint(32)+' '+tx.inMessage?.info.dest?.toString());
   assert.notEqual(tx.description.aborted,true);
  }
  return res;
 };
 const member=await get(registry,'get_member',[{type:'slice',cell:beginCell().storeAddress(one.address).endCell()}]);member.readBigNumber();const seq=member.readNumber(),attempt=contractAddress(0,attemptInit(art,registry,one.address,round,seq,BigInt('0x'+pk.toString('hex'))));
 await dispatch(op(1).storeBuffer(pk),1,addrKey(one.address));
 b.prevBlocks={lastMcBlocks:[h(300,4)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(300,4),h(200,2),h(100,1)]};
 await dispatch(op(2),1,addrKey(one.address));
 const alpha=beginCell().storeUint(0x474c4331,32).storeAddress(one.address).storeUint(round,32).storeUint(seq,32).storeBuffer(Buffer.alloc(32,2)).storeBuffer(pk).endCell().hash();
 const proof=vrfProve(Buffer.alloc(32,7),alpha);
 await send(one,attempt,op(6).storeRef(beginCell().storeBuffer(Buffer.from(proof.proof)).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(proof.output)).endCell()),'0.5');
 assert.equal((await get(attempt,'get_attempt')).readNumber(),11);
 if(both){
  const m=await get(registry,'get_member',[{type:'slice',cell:beginCell().storeAddress(two.address).endCell()}]);m.readBigNumber();const s=m.readNumber(),a=contractAddress(0,attemptInit(art,registry,two.address,round,s,BigInt('0x'+pk2.toString('hex'))));
  await dispatch(op(1).storeBuffer(pk2),1,addrKey(two.address));await dispatch(op(2),1,addrKey(two.address));
  const v=vrfProve(Buffer.alloc(32,8),beginCell().storeUint(0x474c4331,32).storeAddress(two.address).storeUint(round,32).storeUint(s,32).storeBuffer(Buffer.alloc(32,2)).storeBuffer(pk2).endCell().hash());
  await send(two,a,op(6).storeRef(beginCell().storeBuffer(Buffer.from(v.proof)).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(v.output)).endCell()),'0.5');
  assert.equal((await get(a,'get_attempt')).readNumber(),11);
 }
 b.now=end;await dispatch(op(2));b.prevBlocks={lastMcBlocks:[h(500,5)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(500,5),h(400,6)]};
 await dispatch(op(3));
 const opening=await dispatch(op(32));assert.equal(opening.transactions.length,1);
 const g=await get(registry,'get_group',[{type:'int',value:0n}]);for(let i=0;i<6;i++)g.readBigNumber();const expected=g.readBigNumber();
 const snapshot=decodeRoundCell((await b.getContract(registry)).accountState.state.data);
 const derived=actionGroup(registry,snapshot.round,snapshot.election,0,dict16(snapshot.election.groupsCell).get(0),one.address);
 assert.equal(derived.expected,expected);assert.equal(derived.status,1);assert.equal(derived.order.length,both?2:1);if(!both)assert.equal(actionGroup(registry,snapshot.round,snapshot.election,0,dict16(snapshot.election.groupsCell).get(0),two.address),null);
 const winner=derived.order[derived.cursor]===one.address.toRawString()?one:two;
 await send(winner,registry,op(11).storeUint(0,16).storeUint(derived.expected,256).storeRef(beginCell().storeBuffer(Buffer.from(ed25519.sign(Buffer.from(derived.expected.toString(16).padStart(64,'0'),'hex'),Buffer.alloc(32,winner===one?7:8)))).endCell()),'0.1');
 await dispatch(op(14));await dispatch(op(20).storeUint(0,16));
 const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());missed.set(addrKey(two.address),beginCell().endCell());
 if(!both)await dispatch(op(23).storeDict(missed));await dispatch(op(15));
 const account=async address=>{const a=(await b.getContract(address)).accountState.state;return {state:'active',code:a.code,data:a.data};};
 const archive=await exportBlock({account},art,registry,0);
 assert.equal(verifyArchive(archive,archive.published).winner,winner.address.toRawString());
 assert.equal(archive.body.participants.length,both?2:1);assert.equal((await pool())[1],1n);
 await assert.rejects(dispatch(op(19).storeUint(0,16).storeUint(12345n,256),5));
 await dispatch(op(0),3);
 const frozen=await pool();assert.equal(frozen[1],2n);assert.ok(frozen[4]>0n&&frozen[4]<=5n*U);
 const refund=await dispatch(op(0),4);
 const transfers=refund.transactions.filter(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.src.equals(registry)&&[one.address,two.address].some(a=>a.equals(t.inMessage.info.dest)));
 assert.equal(transfers.length,2);assert.equal(transfers.reduce((n,t)=>n+t.inMessage.info.value.coins,0n),frozen[4]);
 assert.equal((await pool())[1],3n);assert.equal((await pool())[5],0n);
 const rows=refund.transactions.map(t=>({data:t.raw.toBoc().toString('base64'),transaction_id:{lt:String(t.lt),hash:t.hash().toString('base64')},account:t.address}));
 const auditRpc={transactions:async address=>rows.filter(t=>t.account===addrKey(address))};
 const opts={registry,owners:new Set([one.address,two.address].map(a=>a.toRawString())),pool:{state:3,refund:frozen[4],due:0n}};
 let report=null;
 const delayed={transactions:async address=>address.equals(two.address)?[]:auditRpc.transactions(address)};
 for(let i=0;i<5;i++)report=await advanceRefundAudit(delayed,opts,report,1000+i);
 assert.notEqual(report.status,'confirmed');assert.equal(Object.values(report.transfers).find(t=>t.owner===two.address.toRawString()).credited,'0');
 for(let i=0;i<5;i++)report=await advanceRefundAudit(auditRpc,opts,report,130000+i);
 assert.equal(report.status,'confirmed');assert.equal(BigInt(report.outbound),frozen[4]);assert.equal(BigInt(report.credited),frozen[4]);assert.equal(Object.keys(report.transfers).length,2);

 console.log('two members contributed',String(5n*U),'refunded',String(frozen[4]),'net pool cost',String(5n*U-frozen[4]));
 await assert.rejects(dispatch(op(0),4));
 // Storage may be offline at refund time; publish later without spending refund money.
 const beforeArchive=(await pool()).slice(2);
 await dispatch(op(19).storeUint(0,16).storeUint(12345n,256),5);
 const afterArchive=await pool();assert.equal(afterArchive[1],3n);assert.deepEqual(afterArchive.slice(2),beforeArchive);
 const gg=await get(registry,'get_group',[{type:'int',value:0n}]);
 for(let i=0;i<7;i++)gg.readBigNumber();gg.readCell();gg.readCell();gg.readBigNumber();gg.readBigNumber();assert.equal(gg.readBigNumber(),12345n);
 await assert.rejects(dispatch(op(19).storeUint(0,16).storeUint(12346n,256),5));
});

test('payout success attestation with funded allowance and operator signature; replay rejected',async()=>{
 const b=await Blockchain.create();b.now=start;
 const admin=await b.treasury('pa'),master=await b.treasury('pm'),jet=await b.treasury('pj'),owner=await b.treasury('po');
 const vi=vaultInit(art,admin.address,master.address),vault=contractAddress(0,vi);
 const send=async(w,body,value,init)=>w.send({to:vault,value:toNano(value),body:body.endCell(),init});
 await send(admin,op(1).storeAddress(jet.address),'0.5',vi);
 await send(jet,op(0x7362d09c).storeUint(1,64).storeCoins(100n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32),'0.5');
 await send(owner,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15');
 const r=await send(owner,op(9).storeUint(10n*U,120),'0.37');
 const transfer=r.transactions.flatMap(t=>[...t.outMessages.values()]).find(m=>m.info.type==='internal'&&m.info.dest.equals(jet.address));
 const s=transfer.body.beginParse();assert.equal(s.loadUint(32),0x0f8a7ea5);const query=s.loadUintBig(64);
 const trace='a'.repeat(64),now=b.now;const wrong=keyPairFromSeed(Buffer.alloc(32,20));
 const sendExt=async e=>{const {loadMessage,Cell}=await import('@ton/core');return b.sendMessage(loadMessage(Cell.fromBoc(e.boc)[0].beginParse()));};
 await assert.rejects(sendExt(payoutEnvelope({vault,query,trace,now,secretKey:wrong.secretKey})));
 const e=payoutEnvelope({vault,query,trace,now,secretKey:keys.secretKey});
 const result=await sendExt(e);
 assert.equal(result.transactions[0].description.computePhase.exitCode,0);
 const p=(await b.runGetMethod(vault,'get_pending')).stackReader.readCellOpt();assert.equal(p,null);
 await assert.rejects(sendExt(e));
});
for(const [count,exhausted] of [[1,false],[10,false],[1,true]])test('all missed: '+count+' funded members, '+(exhausted?'exhausted gas closes without dummy payout':'no empty-round spending, refunds in bounded batches'),async()=>{
 const b=await Blockchain.create();b.now=start;
 const admin=await b.treasury('ma'),master=await b.treasury('mm'),jet=await b.treasury('mj');
 b.prevBlocks={lastMcBlocks:[h(100,1)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(100,1)]};
 const vi=vaultInit(art,admin.address,master.address),vault=contractAddress(0,vi),registry=contractAddress(0,roundInit(art,vault,round,0n));
 const send=async(w,body,value,init)=>w.send({to:vault,value:toNano(value),body:body.endCell(),init});
 await send(admin,op(1).storeAddress(jet.address),'0.5',vi);
 await send(jet,op(0x7362d09c).storeUint(1,64).storeCoins(1000n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32),'0.5');
 const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
 const owners=[];
 for(let i=0;i<count;i++){
  const w=await b.treasury('m'+i);owners.push(w.address);
  await send(w,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15');
  await send(w,op(i?6:24).storeUint(round,32).storeBuffer(Buffer.from(vrfPublicKey(Buffer.alloc(32,i+1)))).storeUint(50000000n,64).storeUint(10000000n,120),i?'2.77':'2.95');
  missed.set(addrKey(w.address),beginCell().endCell());
 }
 const pool=async()=>{const s=(await b.runGetMethod(registry,'get_gas_pool')).stackReader;return Array.from({length:6},()=>s.readBigNumber());};
 const dispatch=async(body,kind=0)=>{
  const seq=Number((await pool())[0]),e=poolEnvelope({registry,round,nonce:seq,now:b.now,kind,body:body.endCell(),secretKey:keys.secretKey});
  const res=await b.sendMessage(e.message);
  for(const tx of res.transactions)if(tx.description.computePhase?.type==='vm')assert.equal(tx.description.computePhase.exitCode,0);
  assert.equal((await pool())[0],BigInt(seq+1));
  return res;
 };
 assert.equal((await pool())[2],BigInt(count)*2500000000n);
 b.now=end;await dispatch(op(2));b.prevBlocks={lastMcBlocks:[h(500,5)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(500,5),h(200,2)]};
 await dispatch(op(3));await dispatch(op(6));await dispatch(op(23).storeDict(missed));await dispatch(op(15));
 if(exhausted)(await b.getContract(registry)).balance=30000000n;
 await dispatch(op(0),3);const frozen=await pool();let refunded=0n, recipients=0;
 if(exhausted){assert.equal(frozen[1],3n);assert.equal(frozen[4],0n);assert.equal(frozen[5],0n);return;}
 while((await pool())[1]===2n){
  const r=await dispatch(op(0),4);
  for(const t of r.transactions){const m=t.inMessage;if(m?.info.type==='internal'&&m.info.src.equals(registry)&&owners.some(a=>a.equals(m.info.dest))){refunded+=m.info.value.coins;recipients++;}}
 }
 assert.equal(recipients,count);assert.equal(refunded,frozen[4]);assert.equal((await pool())[5],0n);
 console.log('missed',count,'total',String(frozen[2]),'refund',String(refunded),'net pool cost',String(frozen[2]-refunded));
});

test('seasonal population 320: recycled gas exceeds old gross cap without operator wallet; final recovery with rotated key',async()=>{
 const b=await Blockchain.create(),id=1500100,ts=id*1200;b.now=ts;
 const admin=await b.treasury('sa'),master=await b.treasury('sm'),jet=await b.treasury('sj');
 const vi=vaultInit(art,admin.address,master.address),vault=contractAddress(0,vi),registry=contractAddress(0,roundInit(art,vault,id,0n));
 b.prevBlocks={lastMcBlocks:[h(100,1)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(100,1)]};
 const send=(w,to,body,value,init)=>w.send({to,value:toNano(value),body:body.endCell(),init});
 const ok=r=>{for(const tx of r.transactions)if(tx.description.computePhase?.type==='vm')assert.equal(tx.description.computePhase.exitCode,0);};
 ok(await send(admin,vault,op(1).storeAddress(jet.address),'0.5',vi));
 ok(await send(jet,vault,op(0x7362d09c).storeUint(1,64).storeCoins(10000n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32),'0.5'));
 let first;
 for(let i=0;i<320;i++){
  const w=await b.treasury('season'+i);if(!i)first=w;
  ok(await send(w,vault,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15'));
 }
 ok(await send(first,vault,op(24).storeUint(id,32).storeBuffer(Buffer.from(vrfPublicKey(Buffer.alloc(32,13)))).storeUint(50000000n,64).storeUint(10000000n,120),'2.95'));
 const get=async(a,n,args=[]) => (await b.runGetMethod(a,n,args)).stackReader;
 const pool=async()=>{const s=await get(registry,'get_gas_pool');return Array.from({length:6},()=>s.readBigNumber());};
 let signer=keys;
 const dispatch=async(body,kind=0)=>{
  const nonce=Number((await pool())[0]),e=poolEnvelope({registry,round:id,nonce,now:b.now,kind,body:body.endCell(),secretKey:signer.secretKey});
  const r=await b.sendMessage(e.message);ok(r);assert.equal((await pool())[0],BigInt(nonce+1));return r;
 };
 b.now=ts+900;await dispatch(op(2));b.prevBlocks={lastMcBlocks:[h(500,5)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(500,5),h(200,2)]};
 await dispatch(op(3));await dispatch(op(6));
 const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());missed.set(addrKey(first.address),beginCell().endCell());await dispatch(op(23).storeDict(missed));
 await dispatch(op(15));
 let steps=0;
 while((await get(vault,'get_season',[{type:'int',value:BigInt(id)}])).readNumber()!==3){assert.ok(steps++<40);await dispatch(op(18).storeUint(id,32),2);}
 assert.ok((await pool())[3]>(await pool())[2],'gross must exceed original contributions');
 const replacement=keyPairFromSeed(Buffer.alloc(32,27));
 const before=(await pool())[0],old=poolEnvelope({registry,round:id,nonce:Number(before),now:b.now,body:op(15).endCell(),secretKey:keys.secretKey});
 const bad=await send(first,vault,op(25).storeBuffer(replacement.publicKey),'0.2');assert.ok(bad.transactions.some(t=>t.description.computePhase?.exitCode===113));
 ok(await send(admin,vault,op(25).storeBuffer(replacement.publicKey),'0.2'));
 ok(await send(admin,vault,op(26).storeUint(id,32),'0.25'));assert.equal((await pool())[0],before+1n);
 await assert.rejects(b.sendMessage(old.message));
 signer=replacement;await dispatch(op(15));assert.equal((await pool())[1],1n);
 // Simulate missing signer: permissionless sponsored seal and refund.
 ok(await send(first,registry,op(29),'0.2'));assert.equal((await pool())[1],2n);
 ok(await send(first,registry,op(30),'0.2'));assert.equal((await pool())[1],3n);
 assert.equal((await pool())[5],0n);
 console.log('season steps',steps,'gross',String((await pool())[3]),'total deposits',String((await pool())[2]));
});

test('member-only topup increases refundable credit, proportional return even after key loss',async()=>{
 const b=await Blockchain.create();b.now=start;
 const admin=await b.treasury('ta'),master=await b.treasury('tm'),jet=await b.treasury('tj'),one=await b.treasury('t1'),two=await b.treasury('t2'),outsider=await b.treasury('tx');
 const vi=vaultInit(art,admin.address,master.address),vault=contractAddress(0,vi),registry=contractAddress(0,roundInit(art,vault,round,0n));
 b.prevBlocks={lastMcBlocks:[h(100,1)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(100,1)]};
 const send=(w,to,body,value,init)=>w.send({to,value:toNano(value),body:body.endCell(),init});
 const ok=r=>{for(const tx of r.transactions)if(tx.description.computePhase?.type==='vm')assert.equal(tx.description.computePhase.exitCode,0);};
 ok(await send(admin,vault,op(1).storeAddress(jet.address),'0.5',vi));
 ok(await send(jet,vault,op(0x7362d09c).storeUint(1,64).storeCoins(100n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32),'0.5'));
 const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
 for(const [i,w] of [one,two].entries()){
  ok(await send(w,vault,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15'));
  ok(await send(w,vault,op(i?6:24).storeUint(round,32).storeBuffer(Buffer.from(vrfPublicKey(Buffer.alloc(32,i+7)))).storeUint(50000000n,64).storeUint(10000000n,120),i?'2.77':'2.95'));missed.set(addrKey(w.address),beginCell().endCell());
 }
 const pool=async()=>{const s=(await b.runGetMethod(registry,'get_gas_pool')).stackReader;return Array.from({length:6},()=>s.readBigNumber());};
 ok(await send(one,registry,op(28),'1.05'));assert.equal((await pool())[2],6n*U);
 const bad=await send(outsider,registry,op(28),'1');assert.ok(bad.transactions.some(t=>t.description.computePhase?.exitCode===105));assert.equal((await pool())[2],6n*U);
 b.now=end;
 ok(await send(one,registry,op(2),'0.2'));b.prevBlocks={lastMcBlocks:[h(500,5)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(500,5),h(200,2)]};
 for(const n of [3,6])ok(await send(one,registry,op(n),'0.2'));
 ok(await send(one,registry,op(23).storeDict(missed),'0.2'));ok(await send(one,registry,op(15),'0.2'));
 ok(await send(outsider,registry,op(29),'0.2'));const frozen=await pool();
 const r=await send(outsider,registry,op(30),'0.2');ok(r);
 const amounts=new Map(r.transactions.filter(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.src.equals(registry)&&[one.address,two.address].some(a=>a.equals(t.inMessage.info.dest))).map(t=>[t.inMessage.info.dest.toRawString(),t.inMessage.info.value.coins]));
 const x=amounts.get(one.address.toRawString()),y=amounts.get(two.address.toRawString());
 assert.equal(x+y,frozen[4]);assert.ok(x>=frozen[4]*3500000000n/(6n*U)&&x<=frozen[4]*3500000000n/(6n*U)+1n);
 assert.equal((await pool())[1],3n);
});

test('10 competing first launchers: only one registry; rejected launch never adds pool credit or locks GLC; same-slot joins recover',async()=>{
 const b=await Blockchain.create();b.now=start;
 const admin=await b.treasury('race-admin'),master=await b.treasury('race-master'),jet=await b.treasury('race-jet');
 b.prevBlocks={lastMcBlocks:[h(100,1)],prevKeyBlock:h(90,3),lastMcBlocks100:[h(100,1)]};
 const vi=vaultInit(art,admin.address,master.address),vault=contractAddress(0,vi),registry=contractAddress(0,roundInit(art,vault,round,0n));
 const send=async(w,body,value,init)=>w.send({to:vault,value:toNano(value),body:body.endCell(),init});
 const exit=x=>x.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(vault)).description.computePhase.exitCode;
 const get=async(a,n,args=[]) => (await b.runGetMethod(a,n,args)).stackReader;
 const deposit=(w)=>get(vault,'get_profile',[{type:'slice',cell:beginCell().storeAddress(w.address).endCell()}]);
 const pool=async()=>{const s=await get(registry,'get_gas_pool');s.readBigNumber();s.readBigNumber();return s.readBigNumber();};
 assert.equal(exit(await send(admin,op(1).storeAddress(jet.address),'0.5',vi)),0);
 assert.equal(exit(await send(jet,op(0x7362d09c).storeUint(1,64).storeCoins(1000n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32),'0.5')),0);
 const members=[];
 for(let i=0;i<10;i++){const w=await b.treasury('race-'+i);assert.equal(exit(await send(w,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15')),0);members.push(w);}
 const payload=(i,opcode)=>op(opcode).storeUint(round,32).storeBuffer(Buffer.from(vrfPublicKey(Buffer.alloc(32,i+1)))).storeUint(50000000n,64).storeUint(10000000n,120);
 assert.equal(exit(await send(members[0],payload(0,24),'2.95')),0);
 for(let i=1;i<10;i++){
  // TON serializes calls to the same account; all attempts use the same block-time.
  const before=await pool(),p=await deposit(members[i]),values=[];while(p.remaining)values.push(p.readBigNumber());
  assert.notEqual(exit(await send(members[i],payload(i,24),'2.95')),0);
  const q=await deposit(members[i]),after=[];while(q.remaining)after.push(q.readBigNumber());
  assert.deepEqual(after,values);assert.equal(await pool(),before);
 }
 for(let i=1;i<10;i++)assert.equal(exit(await send(members[i],payload(i,6),'2.77')),0);
 assert.equal(await pool(),25000000000n);
 const r=await get(registry,'get_round');r.readNumber();r.readNumber();r.readNumber();assert.equal(r.readNumber(),10);
 assert.notEqual(exit(await send(members[0],payload(0,6),'2.77')),0);assert.equal(await pool(),25000000000n);
});
