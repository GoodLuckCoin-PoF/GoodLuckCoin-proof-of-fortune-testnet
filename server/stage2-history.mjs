import {Dictionary} from '@ton/core';
import {readRound,readElection,dict16,dict256,keyAddr,hex} from '../src/stage2-sdk.mjs';
import {readStoredGroup} from './stage2-keeper.mjs';

export function vaultRounds(data){
 const p=data.beginParse();
 p.skip(120*3+64);p.loadRef();
 p.loadDict(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
 const records=p.loadDict(Dictionary.Keys.Uint(32),Dictionary.Values.Cell());
 p.loadDict(Dictionary.Keys.BigUint(64),Dictionary.Values.Cell());
 const authorized=p.loadUint(32),finalized=p.loadUint(32),head=p.loadUintBig(256);
 return {records,authorized,finalized,head};
}
export function historyReader(rpc,art,vault,fast=false){
 let cache=null,at=0,pending=null;
 const rounds=new Map();
 async function list(before){
  if(!cache||Date.now()-at>60000){
   if(!pending)pending=(async()=>{
    const v=await rpc.account(vault);
    if(v.state!=='active'||v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Vault unavailable');
    cache=vaultRounds(v.data);at=Date.now();
   })().finally(()=>{pending=null});
   await pending;
  }
  const ids=[...cache.records.keys()].filter(id=>id<=cache.finalized&&(!before||id<before)).sort((a,b)=>b-a);
  const items=[];
  for(const id of ids.slice(0,3)){
   const registry=keyAddr(cache.records.get(id).beginParse().loadUintBig(256));
   let item=rounds.get(id);
   if(!item||Date.now()-item.at>60000){
    const snapshot=fast?await readCheckedRound(rpc,art,registry):null;
const r=snapshot?.round??readRound(await rpc.get(registry,'get_round',[],art.round.codeHash));
    if(r.id!==id)throw Error('Round mismatch');
    const blocks=[];
    if(r.phase===2){
     const e=snapshot?.election??readElection(await rpc.get(registry,'get_election'));
     for(const [index,c] of dict16(e.groupsCell)){
      const g=readStoredGroup(c,e.epoch,e.timeout);
      if(index>=e.next||g.status!==2||g.published===0n)continue;
      const registered=dict256(r.members);
      const members=[...g.pool].map(([k,c])=>{
       const p=c.beginParse(),weight=p.loadUint(16),output=p.loadRef().beginParse().loadBuffer(64).toString('hex');
       const rec=registered.get(k)?.beginParse();if(!rec)throw Error('Missing canonical membership');
       const pk=hex(rec.loadUintBig(256)),seq=rec.loadUint(32);
       return {wallet:keyAddr(k).toRawString(),luckMilli:weight-1000,output,pk,seq};
      });
      if(members.length!==g.n||!members.some(m=>m.wallet===keyAddr(g.winner).toRawString()))throw Error('Invalid canonical group');
      blocks.push({index,hash:hex(g.published),parent:hex(g.parent),signed:hex(g.signed),bag:g.bag===0n?null:hex(g.bag),winner:keyAddr(g.winner).toString({testOnly:true}),winnerRaw:keyAddr(g.winner).toRawString(),participants:g.n,members});
     }
     blocks.sort((a,b)=>a.index-b.index);
    }
    item={at:Date.now(),id,address:registry.toString({testOnly:true}),start:r.start,end:r.end,count:r.count,verified:r.verifiedCount,phase:r.phase,blocks};
    if(r.gasPool){const g=r.gasPool.beginParse();g.skip(256+32);const state=g.loadUint(2),total=g.loadUintBig(64);g.loadUintBig(64);const refund=g.loadUintBig(64),due=g.loadUintBig(64);item.pool={state,total:String(total),refund:String(refund),due:String(due),paid:String(refund-due)};}
    if(rounds.size>=60)rounds.delete(rounds.keys().next().value);
    rounds.set(id,item);
   }
   items.push(item);
  }
  return {network:'testnet',vault:vault.toRawString(),finalized:cache.finalized,head:hex(cache.head),rounds:items,next:ids.length>3?ids[2]:null};
 }
 return list;
}


export function decodeRoundCell(data){
 const p=data.beginParse();

 const round={
 id:p.loadUint(32),
 start:p.loadUint(32),
 end:p.loadUint(32),
 count:p.loadUint(16),
 verifiedCount:p.loadUint(16),
 phase:p.loadUint(8),
 checkpoint:p.loadUint(32),
 root:p.loadUintBig(256),
 members:p.loadMaybeRef(),
 verified:p.loadMaybeRef(),
 attemptCode:p.loadRef()
 };

 const bundle=round.attemptCode.beginParse();
 if(bundle.remainingBits===32&&bundle.remainingRefs===2&&bundle.loadUint(32)===0x474c5036){round.attemptCode=bundle.loadRef();round.gasPool=bundle.loadRef();}
 const w=p.loadRef().beginParse();

 const election={
 timeout:w.loadUint(32),
 next:w.loadUint(16),
 groups:w.loadUint(16),
 processed:w.loadUint(16),
 stage:w.loadUint(8),
 head:w.loadUintBig(256)
 };

 w.loadAddress();
 w.loadMaybeRef();
 w.loadMaybeRef();
 w.loadMaybeRef();

 election.groupsCell=w.loadMaybeRef();
 election.epoch=w.loadUint(32);
 election.base=w.loadUintBig(256);

 p.endParse();
 w.endParse();

 return {round,election};
}

export async function readCheckedRound(rpc,art,address){
 const a=await rpc.account(address);

 if(a.state!=='active'||
 a.code.hash().toString('hex')!==art.round.codeHash)
 throw Error('Unexpected round code');

 const result=decodeRoundCell(a.data);

 if(result.round.attemptCode.hash().toString('hex')
 !==art.attempt.codeHash)
 throw Error('Unexpected attempt code');

 if(art.operatorPublicKey&&(!result.round.gasPool||result.round.gasPool.beginParse().loadUintBig(256)===0n))throw Error('Invalid round Gas Pool');
 return {...result,balance:a.balance,observedAt:a.observedAt};
}
