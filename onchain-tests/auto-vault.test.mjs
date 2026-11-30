import {ed25519} from '@noble/curves/ed25519.js';
import {publicationHash} from '../src/stage2-sdk.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {mkdtemp,rm,mkdir,readFile,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {exportBlock,verifyArchive,publishArchive,storageAdapter} from '../server/stage2-archive.mjs';
import {compileFunc} from '@ton-community/func-js';
import {Blockchain} from '@ton/sandbox';
import {Cell,Address,beginCell,contractAddress,toNano,Dictionary} from '@ton/core';
import {vrfPublicKey,vrfProve} from '../src/vrf.mjs';
const compile=async f=>{const c=await compileFunc({targets:[f],sources:p=>readFileSync(new URL('../contracts/'+p,import.meta.url),'utf8')});if(c.status!=='ok')throw Error(c.message);return Cell.fromBase64(c.codeBoc)};
const vaultCode=await compile('round-vault.fc'),roundCode=await compile('round-live.fc'),attemptCode=await compile('attempt-round.fc');
const op=n=>beginCell().storeUint(n,32);
const head=(seq,byte)=>({workchain:-1,shard:-9223372036854775808n,seqno:seq,rootHash:Buffer.alloc(32,byte),fileHash:Buffer.alloc(32)});
const U=1000000000n;
const signBlock=(idx,h,secret=Buffer.alloc(32,7))=>op(11).storeUint(idx,16).storeUint(h,256).storeRef(beginCell().storeBuffer(Buffer.from(ed25519.sign(Buffer.from(h.toString(16).padStart(64,'0'),'hex'),secret))).endCell());
function fakeVerified(wallets){
 const verified=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell()),members=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
 for(const [i,w] of wallets.entries()){
  const pk=Buffer.from(vrfPublicKey(Buffer.alloc(32,7))),fund=beginCell().storeUint(20n*U,120).storeUint(10000000n,120).storeUint(10n*U,120).storeUint(0,32).storeUint(1,64).storeUint(1,256).endCell();
  const meta=beginCell().storeBuffer(pk).storeUint(200,32).storeBuffer(Buffer.alloc(32,1)).storeBuffer(Buffer.alloc(32,2)).storeUint(i+1,64).storeRef(beginCell().storeBuffer(Buffer.alloc(80,i+1)).endCell()).storeRef(fund).endCell();
  verified.set(key(w.address),beginCell().storeBuffer(Buffer.alloc(64,i+1)).storeRef(meta).endCell());
  members.set(key(w.address),beginCell().storeBuffer(pk).storeUint(200,32).storeUint(i+1,64).storeRef(fund).endCell());
 }
 return {verified,members};
}
const pk=Buffer.from(vrfPublicKey(Buffer.alloc(32,7)));
const key=a=>BigInt('0x'+a.hash.toString('hex'));
async function setup(profiles=null,deployRegistry=true,round=1500001,rejectPayout=false){
 const b=await Blockchain.create(),admin=await b.treasury('multisig'),master=await b.treasury('test-master'),jet=await b.treasury('mock-jetton-vault-wallet'),owner=await b.treasury('owner'),other=await b.treasury('other');
 const start=round*1200,end=start+900;b.now=start;b.prevBlocks={lastMcBlocks:[head(100,1)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(100,1)]};
 if(typeof profiles==='function')profiles=profiles(owner,other,end);
 let walletAddress=jet.address;
 if(rejectPayout){
  const c=await compileFunc({targets:['reject.fc'],sources:{'reject.fc':'int bits(slice s) asm "SBITS"; () recv_internal(int v, cell msg, slice body) impure { if (bits(body) > 0) { throw(42); } }'}});
  assert.equal(c.status,'ok');const code=Cell.fromBase64(c.codeBoc),data=beginCell().endCell();
  walletAddress=contractAddress(0,{code,data});
  await admin.send({to:walletAddress,value:toNano('0.5'),init:{code,data},body:beginCell().endCell()});
 }
 const cfg=beginCell().storeAddress(admin.address).storeAddress(master.address).storeAddress(null).storeBit(0).storeRef(roundCode).storeRef(attemptCode).endCell();
 const data=beginCell().storeUint(0,120).storeUint(0,120).storeUint(0,120).storeUint(0,64).storeRef(cfg).storeDict(profiles).storeDict(null).storeDict(null).storeUint(0,32).storeUint(0,32).storeUint(0,256).endCell();
 const vault=contractAddress(0,{code:vaultCode,data});
 const send=async(w,to,body,init,value='0.5')=>{const res=await w.send({to,value:toNano(value),body:body.endCell(),init});const tx=res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(to));return {exit:tx.description.computePhase.exitCode,tx,res}};
 const profile=async(w)=>{let r=(await b.runGetMethod(vault,'get_profile',[{type:'slice',cell:beginCell().storeAddress(w.address).endCell()}])).stackReader;return Array.from({length:13},()=>r.readBigNumber())};
 const funds=async()=>{let r=(await b.runGetMethod(vault,'get_funds')).stackReader;return Array.from({length:4},()=>r.readBigNumber())};
 assert.equal((await send(admin,vault,op(1).storeAddress(walletAddress),{code:vaultCode,data})).exit,0);
 const work=beginCell().storeUint(120,32).storeUint(0,16).storeUint(0,16).storeUint(0,16).storeUint(0,8).storeUint(0,256).storeAddress(vault).storeDict(null).storeDict(null).storeDict(null).storeDict(null).storeUint(0,32).storeUint(0,256).endCell();
 const rd=beginCell().storeUint(round,32).storeUint(start,32).storeUint(end,32).storeUint(0,16).storeUint(0,16).storeUint(0,8).storeUint(0,32).storeUint(0,256).storeDict(null).storeDict(null).storeRef(attemptCode).storeRef(work).endCell();
 const registry=contractAddress(0,{code:roundCode,data:rd});
 // Registry deployed by the first entry; not by the keeper/admin.
 const authorize=(r,addr,start,end)=>send(admin,vault,op(3).storeUint(r,32).storeBuffer(addr.hash).storeUint(start,32).storeUint(end,32));

 const deposit=(w,amount,tag=0,from=jet)=>send(from,vault,op(0x7362d09c).storeUint(1,64).storeCoins(amount).storeAddress(w.address).storeBit(0).storeUint(tag,32));
 const verify=(w,r=round,max=100000000n)=>send(w,vault,op(5).storeUint(0,32).storeUint(max,64));
 const enter=async(w,r=round,maxTon=50000000n,maxGlc=10000000n)=>{const c=(await b.runGetMethod(vault,'get_chain')).stackReader;const active=c.readNumber();return send(w,vault,op(active===0?24:6).storeUint(r,32).storeBuffer(pk).storeUint(maxTon,64).storeUint(maxGlc,120));};
 return {b,admin,master,jet,owner,other,start,end,round,vault,registry,send,deposit,verify,enter,profile,funds,authorize};
}
test('user-funded canonical launch, real VRF, signed block, archival validation and settlement',async()=>{
 const {b,admin,jet,owner,other,start,end,round,vault,registry,send,deposit,verify,enter,profile,funds}=await setup();
 assert.equal((await deposit(owner,1000n*U,0,other)).exit,113);
 assert.equal((await deposit(admin,100n*U,0x474c4352)).exit,0);
 assert.equal((await deposit(owner,20n*U)).exit,0);
 assert.equal((await deposit(other,20n*U)).exit,0);
 assert.equal((await funds())[0],100n*U);

 assert.equal((await enter(owner)).exit,118);
 assert.equal((await verify(owner,round,1n)).exit,117);
 const verification=await verify(owner);assert.equal(verification.exit,0);
 assert.ok(verification.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(admin.address)&&t.inMessage.info.value.coins===100000000n));
 assert.equal((await verify(owner)).exit,118);
 assert.equal((await enter(owner,round,1n)).exit,117);
 const entry=await enter(owner);assert.equal(entry.exit,0);
 assert.ok(entry.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry)&&t.description.computePhase.exitCode===0));
 assert.ok(entry.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(admin.address)&&t.inMessage.info.value.coins===50000000n));
 assert.equal((await profile(owner))[11],BigInt(round));assert.equal((await profile(owner))[12],0n);
 assert.equal((await profile(owner))[6],40n*U-10000000n);assert.deepEqual((await funds()).slice(0,3),[70n*U,10000000n,10n*U]);
 assert.equal((await enter(owner)).exit,118);assert.equal((await send(owner,vault,op(9).storeUint(U,120))).exit,118);
 assert.equal((await verify(other)).exit,0);assert.equal((await enter(other)).exit,0);
 const m=(await b.runGetMethod(registry,'get_member',[{type:'slice',cell:beginCell().storeAddress(owner.address).endCell()}])).stackReader;
 m.readBigNumber();const seq=m.readNumber(),hash=m.readBigNumber();assert.equal(seq,200);
 const empty=beginCell().endCell(),ad=beginCell().storeAddress(owner.address).storeUint(round,32).storeUint(0,8).storeUint(seq,32).storeBuffer(pk).storeUint(0,256).storeRef(empty).storeRef(empty).storeRef(beginCell().storeAddress(registry).endCell()).endCell();
 const attempt=contractAddress(0,{code:attemptCode,data:ad});assert.equal(key(attempt),hash);
 assert.equal((await send(other,attempt,op(1).storeBuffer(pk),{code:attemptCode,data:ad})).exit,0);
 b.prevBlocks={lastMcBlocks:[head(300,4)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(300,4),head(200,2),head(100,1)]};
 assert.equal((await send(other,attempt,op(2))).exit,0);
 const alpha=beginCell().storeUint(0x474c4331,32).storeAddress(owner.address).storeUint(round,32).storeUint(seq,32).storeBuffer(Buffer.alloc(32,2)).storeBuffer(pk).endCell().hash();
 const p=vrfProve(Buffer.alloc(32,7),alpha);
 const proof=op(6).storeRef(beginCell().storeBuffer(Buffer.from(p.proof)).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(p.output)).endCell());
 assert.equal((await send(other,attempt,proof)).exit,60);
 const result=await send(owner,attempt,proof,undefined,'0.5');
 assert.equal(result.exit,0);
 for (const tx of result.res.transactions) {
   if(tx.inMessage?.info.type==='internal')console.log('auto',tx.inMessage.info.dest.toString(),tx.description.computePhase?.exitCode,tx.description.computePhase?.gasUsed?.toString(),tx.totalFees.coins.toString());
 }
 const stage=(await b.runGetMethod(attempt,'get_attempt')).stackReader.readNumber();
 assert.equal(stage,11);
 const refund=result.res.transactions.filter(tx=>tx.inMessage?.info.type==='internal'&&tx.inMessage.info.dest.equals(owner.address)&&tx.inMessage.info.src.equals(registry));
 assert.equal(refund.length,1);
 assert.ok(refund[0].inMessage.info.value.coins>0n);
 console.log('auto unused refund',refund[0].inMessage.info.value.coins.toString());
 const confirmed=(await b.runGetMethod(registry,'get_member',[{type:'slice',cell:beginCell().storeAddress(owner.address).endCell()}])).stackReader;
 confirmed.readBigNumber();confirmed.readNumber();confirmed.readBigNumber();assert.equal(confirmed.readNumber(),-1);
 b.now=end;assert.equal((await send(owner,registry,op(2))).exit,0);
 b.prevBlocks={lastMcBlocks:[head(500,5)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(500,5),head(400,6)]};
 for(const n of [3,6,7,8,9])assert.equal((await send(owner,registry,op(n))).exit,0);
 const g=(await b.runGetMethod(registry,'get_group',[{type:'int',value:0n}])).stackReader;for(let i=0;i<4;i++)g.readNumber();g.readBigNumber();g.readBigNumber();const expected=g.readBigNumber();
 assert.equal((await send(owner,registry,signBlock(0,expected))).exit,0);
 assert.equal((await send(owner,registry,op(14))).exit,0);
 const art=Object.fromEntries([['round',roundCode],['attempt',attemptCode],['vault',vaultCode]].map(([name,c])=>[name,{codeBoc:c.toBoc().toString('base64'),codeHash:c.hash().toString('hex')}]));
 const rpc={account:async addr=>({state:'active',code:(await b.getContract(addr)).accountState.state.code,data:(await b.getContract(addr)).accountState.state.data}),get:async(addr,name,args=[]) => (await b.runGetMethod(addr,name,args.map(v=>({type:'int',value:BigInt(v)})))).stackReader};
 const archive=await exportBlock(rpc,art,registry,0);
 assert.equal(verifyArchive(archive,archive.published).winner,owner.address.toRawString());
 assert.equal(archive.body.participants[0].deposit_ref.registration_lt,String(entry.res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry)).lt));
 assert.equal(archive.header.round_id,0);assert.equal(archive.header.slot_id,round);
 assert.equal((await b.runGetMethod(vault,'get_next_round_number')).stackReader.readNumber(),1);
 for(const mutate of [a=>a.header.round_id++,a=>a.header.seed='00'.repeat(32),a=>a.header.producer_sig='00'.repeat(64),a=>a.body.participants[0].luck_level_milli++,a=>a.header.merkle_roots.pubkeys='00'.repeat(32)]){const a=structuredClone(archive);mutate(a);assert.throws(()=>verifyArchive(a,archive.published));}
 const broken=structuredClone(archive);broken.proofs[0].proof='00'.repeat(80);
 assert.throws(()=>verifyArchive(broken,archive.published),/VRF proof rejected/);
 const dir=await mkdtemp(join(tmpdir(),'glc-archive-'));
 const id='ab'.repeat(32),calls=[];
 const storage=storageAdapter({fetcher:async(url,opts)=>{calls.push(url.pathname);return new Response(JSON.stringify(url.pathname.endsWith('/create')?{bag_id:id}:url.pathname.endsWith('/details')?{bag_id:id,completed:true,seeding:true}:{ok:true}));}});
 try{
  const receipt=await publishArchive(archive,storage,dir);assert.equal(receipt.bagId,id);assert.deepEqual(await publishArchive(archive,storage,dir),receipt);assert.equal(calls.length,3);
  const peerDir=await mkdtemp(join(tmpdir(),'glc-independent-'));
  try{
   const name=receipt.published+'.json',bag=join(peerDir,id),bytes=await readFile(join(dir,name));
   await mkdir(bag);await writeFile(join(bag,name),bytes);
   let completed=false;
   const peer=storageAdapter({endpoint:'http://127.0.0.1:8193',fetcher:async url=>new Response(JSON.stringify(url.pathname.endsWith('/details')?{bag_id:id,completed,seeding:true,download_all:true,files_count:1,files:[{name,size:bytes.length}],path:bag}:{ok:true}))});
   assert.equal(await peer.downloadCheck(receipt,peerDir),false);
   completed=true;assert.equal(await peer.downloadCheck(receipt,peerDir),true);
   const corrupt=Buffer.from(bytes);corrupt[0]^=1;await writeFile(join(bag,name),corrupt);
   await assert.rejects(peer.downloadCheck(receipt,peerDir),/checksum mismatch/);
  }finally{await rm(peerDir,{recursive:true,force:true});}
 }finally{await rm(dir,{recursive:true,force:true})}
 const bag=12345n;
 assert.equal((await send(owner,registry,op(19).storeUint(0,16).storeUint(bag,256))).exit,96);
 const link=await send(admin,vault,op(19).storeUint(round,32).storeUint(0,16).storeUint(bag,256));assert.equal(link.exit,0);
 assert.ok(link.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry)&&t.description.computePhase.exitCode===0));
 const bg=(await b.runGetMethod(registry,'get_group',[{type:'int',value:0n}])).stackReader;for(let i=0;i<7;i++)bg.readBigNumber();bg.readCellOpt();bg.readCellOpt();bg.readBigNumber();bg.readBigNumber();assert.equal(bg.readBigNumber(),bag);
 const settle=()=>send(owner,registry,op(20).storeUint(0,16));
 const sr=await settle();assert.ok(sr.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(vault)&&t.description.computePhase.exitCode===0));
 await settle();assert.equal((await profile(owner))[7],10n*U);
 const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());missed.set(key(other.address),beginCell().endCell());
 assert.equal((await send(other,registry,op(23).storeDict(missed))).exit,0);
 const outcomes=Dictionary.loadDirect(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell(),(await b.runGetMethod(vault,"get_round_outcomes",[{type:"int",value:BigInt(round)}])).stackReader.readCellOpt());assert.equal(outcomes.size,2);
 assert.equal((await profile(other))[10],4n);assert.equal((await profile(other))[11],0n);
 assert.deepEqual((await funds()).slice(0,3),[50n*U,20000000n,0n]);
 assert.equal((await send(owner,registry,op(15))).exit,0);
 let chain=(await b.runGetMethod(vault,'get_chain')).stackReader;
 assert.equal(chain.readNumber(),round);assert.equal(chain.readNumber(),round);assert.ok(chain.readBigNumber()>0n);
 const opAddress=new Address(0,Buffer.from('e50927c06aef14eba3be8cb84757c70d9bfc5f0342f176a4d1d8718b57795a8b','hex'));
 const {internal}=await import('@ton/sandbox');
 const linked=await b.sendMessage(internal({from:opAddress,to:vault,value:toNano('0.18'),body:op(19).storeUint(round,32).storeUint(0,16).storeUint(bag,256).endCell()}));
 assert.ok(linked.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry)&&t.description.computePhase.exitCode===0));

 const expectedNext=(await b.runGetMethod(vault,'get_expected_round',[{type:'int',value:BigInt(round+1)}])).stackReader.readBigNumber();
 assert.notEqual(expectedNext,key(registry));
 assert.equal((await send(owner,vault,op(8).storeUint(9n*U,120))).exit,119);
 assert.equal((await send(owner,vault,op(9).storeUint(U,120))).exit,0);
 const qp=(await profile(owner))[12];assert.ok(qp>0n);
 assert.equal((await send(owner,vault,op(9).storeUint(U,120))).exit,118);
 assert.equal((await send(other,vault,op(11).storeUint(qp,64).storeUint(1,256))).exit,113);
 assert.equal((await send(admin,vault,op(11).storeUint(qp,64).storeUint(1,256))).exit,0);
 assert.equal((await profile(owner))[12],0n);
 assert.equal((await send(admin,vault,op(11).storeUint(qp,64).storeUint(1,256))).exit,112);
});
function fixture(owner,other,end){
 const d=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
 function p(luck,earned){return beginCell().storeUint(luck,16).storeUint(0,8).storeUint(0,32).storeUint(0,32).storeBit(0).storeUint(end+86400,32).storeUint(20n*U,120).storeUint(earned,120).storeUint(0,32).storeBit(0).storeUint(0,8).storeUint(0,32).storeUint(0,64).endCell();}
 d.set(key(owner.address),p(100,6000n*U));d.set(key(other.address),p(1000,0n));return d;
}
test('withdrawal 10 GLC threshold, pending lock, TEP74 transfer fields, multisig success or recovered transfer',async()=>{
 const {admin,owner,other,vault,jet,send,profile}=await setup(fixture);
 assert.equal((await send(owner,vault,op(8).storeUint(9n*U,120))).exit,119);
 const r=await send(owner,vault,op(8).storeUint(5000n*U,120));assert.equal(r.exit,0);
 const tx=r.res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(jet.address));
 assert.ok(tx);const s=tx.inMessage.body.beginParse();assert.equal(s.loadUint(32),0x0f8a7ea5);const q=s.loadUintBig(64);assert.equal(s.loadCoins(),5000n*U);assert.ok(s.loadAddress().equals(owner.address));assert.ok(s.loadAddress().equals(vault));assert.equal(s.loadBit(),false);assert.equal(s.loadCoins(),1n);
 assert.equal((await profile(owner))[7],1000n*U);assert.equal((await profile(owner))[0],100n);
 assert.equal((await send(other,vault,op(0xd53276db).storeUint(q,64))).exit,0);assert.equal((await profile(owner))[12],q);
 assert.equal((await send(admin,vault,op(17).storeUint(q,64).storeUint(5,256))).exit,113);
 assert.equal((await send(admin,vault,op(11).storeUint(q,64).storeUint(6,256))).exit,0);
 assert.equal((await profile(owner))[0],50n);assert.equal((await profile(owner))[12],0n);
});
test('daily quota: 10 + 4990, rejected over-cap, next UTC day, independent owner',async()=>{
 const {b,admin,owner,other,vault,send,profile}=await setup(fixture);
 const quota=async(w)=>{const s=(await b.runGetMethod(vault,'get_withdrawal_limit',[{type:'slice',cell:beginCell().storeAddress(w.address).endCell()}])).stackReader;return [s.readBigNumber(),s.readBigNumber(),s.readBigNumber()];};
 const pay=async(n)=>{assert.equal((await send(owner,vault,op(8).storeUint(n*U,120))).exit,0);const q=(await profile(owner))[12];assert.equal((await send(admin,vault,op(11).storeUint(q,64).storeUint(6,256))).exit,0);};
 await pay(10n);assert.equal((await quota(owner))[1],10n*U);assert.equal((await quota(other))[1],0n);
 assert.equal((await send(owner,vault,op(8).storeUint(5000n*U,120))).exit,119);
 await pay(4990n);assert.equal((await quota(owner))[1],5000n*U);assert.equal((await profile(owner))[0],50n);
 assert.equal((await send(owner,vault,op(8).storeUint(10n*U,120))).exit,119);
 b.now=(Math.floor(b.now/86400)+1)*86400;assert.equal((await quota(owner))[1],0n);await pay(10n);assert.equal((await quota(owner))[1],10n*U);
});
test('direct Jetton transfer bounce restores pending payout and does not halve luck',async()=>{
 const {b,owner,vault,send,profile}=await setup(fixture,true,1500001,true);
 const r=await send(owner,vault,op(8).storeUint(5000n*U,120));assert.equal(r.exit,0);
 const p=await profile(owner);assert.equal(p[7],6000n*U);assert.equal(p[0],100n);assert.equal(p[12],0n);
 const limit=(await b.runGetMethod(vault,"get_withdrawal_limit",[{type:"slice",cell:beginCell().storeAddress(owner.address).endCell()}])).stackReader;limit.readBigNumber();assert.equal(limit.readBigNumber(),0n);
});
test('seasonal bonus uses all currently verified accounts including nonparticipants; bounded passes idempotent',async()=>{
 const {b,admin,owner,other,vault,registry,send,profile,round,end,deposit,enter,funds}=await setup(fixture,true,1500100);
 await deposit(admin,100n*U,0x474c4352);await enter(owner);
 b.now=end;assert.equal((await send(admin,registry,op(2))).exit,0);
 b.prevBlocks={lastMcBlocks:[head(300,5)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(300,5),head(200,6)]};
 assert.equal((await send(admin,registry,op(3))).exit,0);assert.equal((await send(admin,registry,op(6))).exit,0);
 assert.equal((await send(admin,registry,op(13).storeBuffer(owner.address.hash))).exit,0);
 assert.equal((await send(admin,registry,op(15))).exit,0);
 const read=async()=>{const s=(await b.runGetMethod(vault,'get_season',[{type:'int',value:BigInt(round)}])).stackReader;return [s.readNumber(),s.readNumber(),s.readNumber()];};
 assert.deepEqual(await read(),[1,0,0]);assert.equal((await send(owner,vault,op(18).storeUint(round,32))).exit,0);assert.deepEqual(await read(),[2,1095,2]);
 assert.equal((await send(owner,vault,op(18).storeUint(round,32))).exit,0);assert.deepEqual(await read(),[3,1095,2]);
 assert.equal((await profile(owner))[0],115n);assert.equal((await profile(other))[0],1000n);
 assert.equal((await send(owner,vault,op(18).storeUint(round,32))).exit,118);
 assert.equal((await send(admin,registry,op(15))).exit,0);const s=(await b.runGetMethod(vault,'get_chain')).stackReader;assert.equal(s.readNumber(),round);assert.equal(s.readNumber(),round);
});
test('missed shuffle checkpoint cancels rather than permits seed choice; unlocks member without luck penalty',async()=>{
 const {b,admin,owner,round,vault,registry,send,profile,deposit,verify,enter,end,funds}=await setup();
 await deposit(admin,100n*U,0x474c4352);await deposit(owner,20n*U);await verify(owner);await enter(owner);
 b.now=end;assert.equal((await send(admin,registry,op(2))).exit,0);
 assert.equal((await send(admin,registry,op(16))).exit,77);
 b.prevBlocks={lastMcBlocks:[head(2000,5)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(2000,5),head(1900,6)]};
 assert.equal((await send(admin,registry,op(16))).exit,0);
 assert.equal((await send(admin,registry,op(13).storeBuffer(owner.address.hash))).exit,0);
 assert.equal((await profile(owner))[10],5n);assert.equal((await profile(owner))[11],0n);assert.equal((await funds())[0],80n*U);
 assert.equal((await send(admin,registry,op(15))).exit,0);
});
test('parallel signing all groups, ordered chain publication, late slots expire without extension',async()=>{
 const b=await Blockchain.create();b.now=1000;const keeper=await b.treasury('keeper-parallel');
 const wallets=await Promise.all(Array.from({length:29},(_,i)=>b.treasury('p-'+i)));
 const {verified,members}=fakeVerified(wallets);
 const work=beginCell().storeUint(120,32).storeUint(0,16).storeUint(0,16).storeUint(0,16).storeUint(0,8).storeUint(13,256).storeAddress(null).storeDict(null).storeDict(null).storeDict(null).storeDict(null).storeUint(0,32).storeUint(13,256).endCell();
 const data=beginCell().storeUint(123,32).storeUint(100,32).storeUint(200,32).storeUint(29,16).storeUint(29,16).storeUint(2,8).storeUint(1000,32).storeUint(7,256).storeDict(members).storeDict(verified).storeRef(attemptCode).storeRef(work).endCell();
 const addr=contractAddress(0,{code:roundCode,data});b.now=1000;
 const send=async(w,body,init)=>{const r=await w.send({to:addr,value:toNano('0.5'),body:body.endCell(),init});return r.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(addr)).description.computePhase.exitCode;};
 const group=async i=>{const s=(await b.runGetMethod(addr,'get_group',[{type:'int',value:BigInt(i)}])).stackReader;const n=s.readNumber(),cursor=s.readNumber(),status=s.readNumber(),deadline=s.readNumber(),winner=s.readBigNumber(),signed=s.readBigNumber(),expected=s.readBigNumber(),queue=Dictionary.loadDirect(Dictionary.Keys.Uint(16),Dictionary.Values.Cell(),s.readCellOpt()),pool=s.readCellOpt(),parent=s.readBigNumber(),published=s.readBigNumber();return{n,cursor,status,deadline,winner,signed,expected,queue,parent,published};};
 assert.equal(await send(keeper,op(6),{code:roundCode,data}),0);for(const [step,i] of [7,8,8,8,8,9].entries())assert.equal(await send(keeper,op(i)),0,"step "+step+" op "+i);
 const g0=await group(0),g1=await group(1);assert.equal(g0.n,10);assert.equal(g1.n,19);assert.equal(g0.deadline,g1.deadline);assert.equal(g0.deadline,1120);
 const second=wallets.find(w=>key(w.address)===g1.queue.get(0).beginParse().loadUintBig(256));
 b.now=1119;
 assert.equal(await send(keeper,op(10).storeUint(0,16)),93);
 assert.equal(await send(second,signBlock(1,g1.expected)),0);
 b.now=1120;
 const first=wallets.find(w=>key(w.address)===g0.queue.get(0).beginParse().loadUintBig(256));
 assert.equal(await send(first,signBlock(0,g0.expected)),94);
 assert.equal(await send(keeper,op(10).storeUint(0,16)),0);
 assert.equal((await group(0)).cursor,1);
 assert.equal((await group(0)).deadline,1240);
 assert.equal(await send(keeper,op(14)),93); // must not skip unpublished prior group
 b.now=1000+120*10;assert.equal(await send(keeper,op(10).storeUint(0,16)),0);
 assert.equal((await group(0)).status,3);assert.equal(await send(keeper,op(14)),0);assert.equal(await send(keeper,op(14)),0);
 const signed=await group(1);const auth=(await b.runGetMethod(addr,'get_block_authorization',[{type:'int',value:1n}])).stackReader.readCell();const expected=publicationHash(13n,g1.expected,auth);assert.equal(signed.parent,13n);assert.equal(signed.published,BigInt('0x'+expected.toString('hex')));assert.equal((await group(0)).published,0n);
});
test('restricted keeper attests successful payout once, cannot recover failures, alter fees, pause, sweep or bind before finalization',async()=>{
 const {b,admin,owner,other,vault,send,profile,round}=await setup(fixture);
 const operator=new Address(0,Buffer.from('e50927c06aef14eba3be8cb84757c70d9bfc5f0342f176a4d1d8718b57795a8b','hex'));
 const {internal}=await import('@ton/sandbox');
 const run=async(body)=>{
  const x=await b.sendMessage(internal({from:operator,to:vault,value:toNano('0.5'),body:body.endCell()}));
  return x.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(vault)).description.computePhase.exitCode;
 };
 assert.equal(await run(op(4).storeBit(1)),113);
 assert.equal(await run(op(21).storeUint(100000000n,64).storeUint(0,64)),113);
 assert.equal(await run(op(10).storeUint(1,120)),113);
 assert.equal(await run(op(19).storeUint(round,32).storeUint(0,16).storeUint(1,256)),113);
 assert.equal((await send(owner,vault,op(8).storeUint(5000n*U,120))).exit,0);
 const q=(await profile(owner))[12];
 assert.equal(await run(op(17).storeUint(q,64).storeUint(1,256)),113);
 assert.equal((await send(other,vault,op(11).storeUint(q,64).storeUint(1,256))).exit,113);
 assert.equal(await run(op(11).storeUint(q,64).storeUint(7,256)),0);
 assert.equal((await profile(owner))[7],1000n*U);
 assert.equal((await profile(owner))[0],50n);
 assert.equal((await profile(owner))[12],0n);
 assert.equal(await run(op(11).storeUint(q,64).storeUint(7,256)),112);
 assert.equal((await profile(owner))[0],50n);
});

test('fast signing: 2 registered / 1 verified, sole expiry, next verified candidate signs without Keeper advance',async()=>{
 const b=await Blockchain.create();b.now=1000;
 const fourth=await b.treasury('fast-fourth'),caller=await b.treasury('fast-caller'),one=await b.treasury('fast-one'),two=await b.treasury('fast-two'),three=await b.treasury('fast-three');
 const {actionGroup}=await import('../server/stage27-action-state.mjs');
 const {decodeRoundCell}=await import('../server/stage2-history.mjs');
 const {dict16}=await import('../src/stage2-sdk.mjs');
 const {signingSlot}=await import('../src/round-actions.mjs');
 async function fixture(verifiedWallets,epoch=1000){
  b.now=epoch;const {verified,members}=fakeVerified(verifiedWallets);
  const work=beginCell().storeUint(120,32).storeUint(0,16).storeUint(0,16).storeUint(0,16).storeUint(0,8).storeUint(13,256).storeAddress(caller.address).storeDict(null).storeDict(null).storeDict(null).storeDict(null).storeUint(0,32).storeUint(13,256).endCell();
  const data=beginCell().storeUint(123,32).storeUint(100,32).storeUint(200,32).storeUint(Math.max(2,verifiedWallets.length),16).storeUint(verifiedWallets.length,16).storeUint(2,8).storeUint(1000,32).storeUint(7,256).storeDict(members).storeDict(verified).storeRef(attemptCode).storeRef(work).endCell();
  const addr=contractAddress(0,{code:roundCode,data});
  const send=async(w,body,init)=>{const res=await w.send({to:addr,value:toNano('0.5'),body:body.endCell(),init});return res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(addr)).description.computePhase.exitCode;};
  const exit=await send(caller,op(32),{code:roundCode,data});
  if(verifiedWallets.length>3){assert.equal(exit,93);return null;}
  assert.equal(exit,0);
  const {round:r,election:e}=decodeRoundCell((await b.getContract(addr)).accountState.state.data);
  assert.equal(e.stage,3);assert.equal(e.epoch,epoch);assert.equal(e.groups,1);
  const group=owner=>actionGroup(addr,r,e,0,dict16(e.groupsCell).get(0),owner);
  return {addr,send,group};
 }
 let f=await fixture([one]);let g=f.group(one.address);assert.equal(g.order.length,1);assert.equal(f.group(two.address),null);
 assert.equal(g.deadline,1120);assert.equal(signingSlot(g,120,1119).status,1);assert.equal(signingSlot(g,120,1120).status,3);
 b.now=1120;assert.equal(await f.send(one,signBlock(0,g.expected)),94);
 assert.equal(await f.send(caller,op(10).storeUint(0,16)),0);
 f=await fixture([one,two],1200);g=f.group(one.address);const first=[one,two].find(w=>w.address.toRawString()===g.order[0]),second=[one,two].find(w=>w.address.toRawString()===g.order[1]);
 const slot=signingSlot(g,120,1320);assert.equal(slot.cursor,1);assert.equal(slot.deadline,1440);
 assert.equal(await f.send(second,signBlock(0,slot.expected)),94); // early
 b.now=1320;assert.equal(await f.send(first,signBlock(0,g.expected)),94);
 assert.equal(await f.send(three,signBlock(0,slot.expected)),94);
 assert.equal(await f.send(second,signBlock(0,slot.expected)),0);
 const read=(await b.runGetMethod(f.addr,'get_group',[{type:'int',value:0n}])).stackReader;
 assert.equal(read.readNumber(),2);assert.equal(read.readNumber(),1);assert.equal(read.readNumber(),2);
 f=await fixture([one,two,three],1400);assert.equal(f.group(one.address).order.length,3);
 assert.equal(await fixture([one,two,three,fourth],1500),null);
});
