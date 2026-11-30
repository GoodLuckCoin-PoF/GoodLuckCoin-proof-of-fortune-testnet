import {Dictionary,beginCell} from '@ton/core';
import {dict256,dict16,keyAddr,op} from '../src/stage2-sdk.mjs';
import {planElection,readStoredGroup} from './stage2-keeper.mjs';
import {createVrfPreparation} from './stage25-vrf-auto.mjs';
const prepareVrf=createVrfPreparation();
export function readRoundRecord(cell){
 const p=cell.beginParse(),address=keyAddr(p.loadUintBig(256)),start=p.loadUint(32),end=p.loadUint(32),committed=p.loadUint(16),settled=p.loadUint(16),season=p.loadUint(2);
 p.skip(64+32);p.loadMaybeRef();const outcomes=dict256(p.loadMaybeRef()),launch=p.remainingBits===64?p.loadUintBig(64):0n;
 p.endParse();return {address,start,end,committed,settled,season,outcomes,launch};
}
// All Vault/round decisions read from the two already code-checked account cells.
// Only masterchain availability or a specific VRF attempt needs another RPC.
export async function fundedAction(rpc,art,vault,snap,record,snapshot,now){
 const {address,committed,settled,season,outcomes,launch}=record,{round:r,election:e}=snapshot;
 if(r.id!==snap.summary.authorized)throw Error('Canonical round mismatch');
 const action=(body,description,value=100000000n,to=address)=>({to,body,value,description});
 if(launch){
  const p=snap.pending.get(launch)?.beginParse();if(!p||p.loadUint(8)!==1)throw Error('Invalid initial grant');
  const owner=p.loadUintBig(256),member=dict256(r.members).get(owner)?.beginParse();
  if(!member)return null;member.skip(256+32);
  if(member.loadUintBig(64)!==launch)throw Error('Initial grant mismatch');
  return action(op(22).storeUint(owner,256).endCell(),'retry initial grant ack',180000000n);
 }
 const head=r.phase===1?await rpc.head():0;
 const body=r.phase===2&&e.stage===0&&r.verifiedCount<=3?op(32).endCell():planElection(r,e,now,head);
 if(body)return action(body,'round '+r.id+' op '+body.beginParse().loadUint(32));
 if(r.phase===0)return prepareVrf(rpc,art,address,r,now);
 if(r.phase!==3&&!(r.phase===2&&e.stage===4))return null;
 if(committed!==settled){
  const members=dict256(r.members),verified=dict256(r.verified),groups=dict16(e.groupsCell);
  for(const [,c] of snap.pending){const p=c.beginParse(),kind=p.loadUint(8),owner=p.loadUintBig(256),round=p.loadUint(32);if(kind===1&&round===r.id&&members.has(owner))return action(op(22).storeUint(owner,256).endCell(),'retry grant ack',180000000n);}
  const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
  for(const [owner] of members)if(!outcomes.has(owner)&&(r.phase===3||!verified.has(owner))){missed.set(owner,beginCell().endCell());if(missed.size===24)break;}
  if(missed.size)return action(op(23).storeDict(missed).endCell(),'settle missed/cancelled batch',180000000n);
  for(const [idx,c] of groups){const g=readStoredGroup(c,e.epoch,e.timeout);if([...g.queue.values()].some(v=>!outcomes.has(v.beginParse().loadUintBig(256))))return action(op(20).storeUint(idx,16).endCell(),'settle group '+idx,180000000n);}
  throw Error('Unresolved admission count');
 }
 if(r.id%100===0&&(season===1||season===2))return action(op(18).storeUint(r.id,32).endCell(),'season batch',100000000n,vault);
 return action(op(15).endCell(),'finalize chain head');
}

// State witnesses are restricted to non-payment, monotonic round-local transitions.
// They never substitute for payout, admission, refund, archive or cross-account receipts.
function rootProgress(e){const c=dict16(e.groupsCell).get(e.groups);if(!c)return 0;return readStoredGroup(c,0,e.timeout).roots?2:1;}
export function roundProgressWitness(body,snapshot){
 const p=body.beginParse(),opcode=p.loadUint(32),{round:r,election:e}=snapshot;
 if([2,3,6,7,8,9,14,16,32].includes(opcode))return {partial:opcode===8?rootProgress(e):0,opcode,phase:r.phase,stage:e.stage,processed:e.processed,groups:e.groups,epoch:e.epoch,next:e.next};
 if(opcode===10){
  const index=p.loadUint(16),c=dict16(e.groupsCell).get(index);
  if(c){const g=readStoredGroup(c,e.epoch,e.timeout);return {opcode,index,cursor:g.cursor,status:g.status};}
 }
 return null;
}
export function roundProgressReached(w,snapshot){
 if(!w)return false;
 const {round:r,election:e}=snapshot;
 switch(w.opcode){
  case 2:return r.phase>0;
  case 3:return r.phase>=2;
  case 16:return r.phase===3;
  case 6:case 32:return r.phase===2&&e.stage>0;
  case 7:return r.phase===2&&(e.stage>1||e.stage===1&&e.processed>w.processed);
  case 8:return r.phase===2&&(e.stage>2||e.stage===2&&(e.groups>w.groups||e.groups===w.groups&&rootProgress(e)>(w.partial??0)));
  case 9:return r.phase===2&&e.epoch>0;
  case 14:return r.phase===2&&e.next>w.next;
  case 10:{
   const c=dict16(e.groupsCell).get(w.index);if(!c)return false;
   const g=readStoredGroup(c,e.epoch,e.timeout);
   return g.status>=2||g.cursor>w.cursor;
  }
  default:return false;
 }
}
