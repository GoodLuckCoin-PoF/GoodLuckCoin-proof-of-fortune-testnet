import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileFunc} from '@ton-community/func-js';
import {Blockchain} from '@ton/sandbox';
import {Address,Cell,beginCell,contractAddress,toNano} from '@ton/core';
import {vrfProve,vrfPublicKey} from '../src/vrf.mjs';
const c=await compileFunc({targets:['attempt-round.fc'],sources:p=>readFileSync(new URL('../contracts/'+p,import.meta.url),'utf8')});
if(c.status!=='ok')throw Error(c.message);
const code=Cell.fromBase64(c.codeBoc),op=n=>beginCell().storeUint(n,32);
const head=(seq,b)=>({workchain:-1,shard:-9223372036854775808n,seqno:seq,rootHash:Buffer.alloc(32,b),fileHash:Buffer.alloc(32)});
for(const variant of ['wrong-output','wrong-seed','valid','low-gas-resume']){
 test('automatic VRF verification '+variant,async()=>{
  const b=await Blockchain.create(),owner=await b.treasury('owner'),keeper=await b.treasury('keeper'),attacker=await b.treasury('attacker'),registry=await b.treasury('registry');
  const secret=Buffer.alloc(32,7),pk=Buffer.from(vrfPublicKey(secret)),round=321,seq=200,empty=beginCell().endCell();
  const data=beginCell().storeAddress(owner.address).storeUint(round,32).storeUint(0,8).storeUint(seq,32).storeBuffer(pk).storeUint(0,256).storeRef(empty).storeRef(empty).storeRef(beginCell().storeAddress(registry.address).endCell()).endCell();
  const init={code,data},address=contractAddress(0,init);
  const get=async()=>{const x=(await b.runGetMethod(address,'get_attempt')).stackReader;return {stage:x.readNumber(),seq:x.readNumber(),pk:x.readBigNumber(),seed:x.readBigNumber()};};
  async function send(sender,body,value='0.5',deploy){const res=await sender.send({to:address,value:toNano(value),body:body.endCell(),init:deploy});const tx=res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(address));return {exit:tx.description.computePhase.exitCode,tx,res};}
  b.prevBlocks={lastMcBlocks:[head(100,1)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(100,1)]};
  assert.equal((await send(keeper,op(1).storeBuffer(Buffer.alloc(32,4)),'0.5',init)).exit,66);
  // Reuse canonical address; sandbox deploy may already be active after failed init.
  assert.equal((await send(keeper,op(1).storeBuffer(pk),'0.1',init)).exit,0);
  assert.equal((await send(attacker,op(2))).exit,64);
  b.prevBlocks={lastMcBlocks:[head(300,4)],prevKeyBlock:head(90,3),lastMcBlocks100:[head(300,4),head(200,2),head(100,1)]};
  assert.equal((await send(keeper,op(2),'0.1')).exit,0);
  const alpha=beginCell().storeUint(0x474c4331,32).storeAddress(owner.address).storeUint(round,32).storeUint(seq,32).storeBuffer(Buffer.alloc(32,2)).storeBuffer(pk).endCell().hash();
  assert.equal((await get()).seed,BigInt('0x'+alpha.toString('hex')));
  assert.equal((await send(attacker,op(2))).exit,61);
  const packet=vrfProve(secret,variant==='wrong-seed'?Buffer.alloc(32,9):alpha);
  if(variant==='wrong-output')packet.output[0]^=1;
  const proof=()=>op(6).storeRef(beginCell().storeBuffer(Buffer.from(packet.proof)).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(packet.output)).endCell());
  assert.equal((await send(attacker,proof())).exit,60);
  assert.equal((await send(attacker,op(7).storeUint(2,8).storeUint(0,256))).exit,60);
  const result=await send(owner,proof(),variant==='low-gas-resume'?'0.12':'0.5');
  assert.equal(result.exit,0);
  if(variant==='wrong-seed'||variant==='wrong-output'){
   assert.equal((await get()).stage,10);
   assert.ok(result.res.transactions.some(t=>t.description.computePhase?.exitCode===(variant==='wrong-seed'?45:46)));
   assert.ok(!result.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry.address)));
   assert.equal((await send(keeper,op(5))).exit,61);
  }else if(variant==='low-gas-resume'){
   assert.ok((await get()).stage<11);
   assert.equal((await send(attacker,op(8))).exit,60);
   const actual=(await b.getContract(address)).accountState.state.data.beginParse();
   actual.loadRef();const work=actual.loadRef();
   const st=(await get()).stage;
   const operator=new Address(0,Buffer.from('e50927c06aef14eba3be8cb84757c70d9bfc5f0342f176a4d1d8718b57795a8b','hex'));
   const {internal}=await import('@ton/sandbox');
   const resume=async(hash)=>{const res=await b.sendMessage(internal({from:operator,to:address,value:toNano('0.5'),body:op(9).storeUint(st,8).storeBuffer(hash).endCell()}));return res.transactions.find(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(address)).description.computePhase.exitCode;};
   assert.equal((await send(attacker,op(9).storeUint(st,8).storeBuffer(work.hash()))).exit,60);
   assert.equal(await resume(Buffer.alloc(32)),61);
   assert.equal(await resume(work.hash()),0);
   assert.equal((await get()).stage,11);
  }else{
   assert.equal((await get()).stage,11);
   assert.ok(result.res.transactions.some(t=>t.inMessage?.info.type==='internal'&&t.inMessage.info.dest.equals(registry.address)));
  }
 });
}
