import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Blockchain} from '@ton/sandbox';
import {Address,beginCell,Cell,contractAddress,toNano} from '@ton/core';
import {compileFunc} from '@ton-community/func-js';
import {readFileSync} from 'node:fs';
import {roundInit,vaultInit,checkedCode,op} from '../src/stage2-sdk.mjs';

const art=JSON.parse(readFileSync(new URL('../public/stage2-contracts.json',import.meta.url)));
const U=1000000000n,round=1500001,start=round*1200,end=start+900;
const h=(seq)=>({workchain:-1,shard:-9223372036854775808n,seqno:seq,rootHash:Buffer.alloc(32,1),fileHash:Buffer.alloc(32,2)});
const getInt=async(b,a,n,args=[])=>{const s=(await b.runGetMethod(a,n,args)).stackReader;return s.readBigNumber()};
const int=x=>({type:'int',value:BigInt(x)});
async function setup({reject=false}={}){
 const b=await Blockchain.create();b.now=start;
 b.prevBlocks={lastMcBlocks:[h(100)],prevKeyBlock:h(90),lastMcBlocks100:[h(100)]};
 const admin=await b.treasury('admin'),jet=await b.treasury('jet'),master=await b.treasury('master'),one=await b.treasury('one'),two=await b.treasury('two');
 const a=structuredClone(art);
 if(reject){
  const c=await compileFunc({targets:['r.fc'],sources:{'r.fc':'() recv_internal(int v, cell m, slice b) impure { throw(42); }'}});
  assert.equal(c.status,'ok');const code=Cell.fromBase64(c.codeBoc);
  a.round={codeHash:code.hash().toString('hex'),codeBoc:c.codeBoc};
 }
 const init=vaultInit(a,admin.address,master.address),vault=contractAddress(0,init),registry=contractAddress(0,roundInit(a,vault,round,0n));
 const send=async(w,to,body,value='0.5',init)=>{const res=await w.send({to,value:toNano(value),body:body.endCell(),init});const tx=res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(to));return {exit:tx.description.computePhase.exitCode,tx,res}};
 const get=async(n,args=[])=>{let s=(await b.runGetMethod(vault,n,args)).stackReader;let arr=[];while(s.remaining)arr.push(s.readBigNumber());return arr};
 const profile=w=>get('get_profile',[{type:'slice',cell:beginCell().storeAddress(w.address).endCell()}]);
 const chain=()=>get('get_chain'),funds=()=>get('get_funds');
 const verify=w=>send(w,vault,op(5).storeUint(0,32).storeUint(100000000n,64),'0.15');
 const join=(w,n=24,r=round,value='0.45',pk=1n)=>send(w,vault,op(n).storeUint(r,32).storeUint(pk,256).storeUint(50000000n,64).storeUint(10000000n,120),value);
 assert.equal((await send(admin,vault,op(1).storeAddress(jet.address),'0.5',init)).exit,0);
 assert.equal((await send(jet,vault,op(0x7362d09c).storeUint(1,64).storeCoins(1000n*U).storeAddress(admin.address).storeBit(0).storeUint(0x474c4352,32))).exit,0);
 return {b,admin,one,two,vault,registry,send,profile,chain,funds,verify,join};
}
test('verification before any round; only verified first entrant creates canonical registry and pays deployment; second joins without another deployment',async()=>{
 const {b,admin,one,two,vault,registry,send,profile,chain,funds,verify,join}=await setup();
 assert.deepEqual(await chain(),[0n,0n,0n]);
 assert.equal((await send(admin,vault,op(3).storeUint(round,32).storeBuffer(registry.hash).storeUint(start,32).storeUint(end,32))).exit,120);
 assert.equal((await join(one)).exit,118);
 assert.equal((await verify(one)).exit,0);assert.equal((await profile(one))[6],20n*U);
 assert.equal((await verify(two)).exit,0);
 assert.equal((await join(one,24,round,'0.449')).exit,117);
 assert.equal((await join(one,24,round+1)).exit,117);
 assert.deepEqual(await chain(),[0n,0n,0n]);
 const launch=await join(one);assert.equal(launch.exit,0);
 const deploy=launch.res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry));
 assert.ok(deploy?.inMessage?.init);assert.equal(deploy.description.computePhase.exitCode,0);
 assert.equal(deploy.inMessage.info.src.toRawString(),vault.toRawString());assert.equal(deploy.inMessage.info.value.coins,300000000n);
 assert.equal(await getInt(b,vault,'get_launch_pending',[int(round)]),0n);
 assert.deepEqual(await chain(),[BigInt(round),0n,0n]);assert.equal((await profile(one))[12],0n);
 assert.equal((await profile(one))[6],20n*U-10000000n);
 assert.equal((await join(two)).exit,115);
 const second=await join(two,6,round,'0.27',2n);assert.equal(second.exit,0);
 assert.ok(second.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry)&&!t.inMessage.init));
 const s=(await b.runGetMethod(registry,'get_round')).stackReader;
 assert.equal(s.readNumber(),round);s.readNumber();s.readNumber();assert.equal(s.readNumber(),2);
 assert.equal((await funds())[2],20n*U);
 assert.equal((await join(one,6)).exit,118);
});
test('failed first grant restores GLC stake, reward reserve, pending state and canonical chain',async()=>{
 const {one,vault,registry,profile,chain,funds,verify,join}=await setup({reject:true});
 assert.equal((await verify(one)).exit,0);
 const before=await funds(),p=await profile(one);
 const attempt=await join(one);
 assert.equal(attempt.exit,0);
 assert.ok(attempt.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry)&&t.description.computePhase.exitCode===42));
 assert.ok(attempt.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(vault)&&t.inMessage.info.bounced&&t.description.computePhase.exitCode===0));
 assert.deepEqual(await chain(),[0n,0n,0n]);
 assert.deepEqual((await funds()).slice(0,3),before.slice(0,3));assert.deepEqual(await profile(one),p);
 assert.equal((await join(one)).exit,0);assert.deepEqual(await chain(),[0n,0n,0n]);
});
test('fixed 20 minute slots and strict five minute admission: before, boundary, expired, next slot',async()=>{
 const {b,one,verify,join,chain}=await setup();
 assert.equal((await verify(one)).exit,0);
 b.now=start+300;assert.equal((await join(one)).exit,117);
 b.now=start+1199;assert.equal((await join(one,24,round+1)).exit,117);
 b.now=start+1200;assert.equal((await join(one,24,round+1)).exit,0);
 assert.equal((await chain())[0],BigInt(round+1));
});
