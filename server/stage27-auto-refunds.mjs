import {Address,Dictionary,loadMessage} from '@ton/core';
import {parseTx,executed} from './stage25-tx-receipt.mjs';
import {isRefundBatch} from './stage27-refund-audit.mjs';
const key=a=>BigInt('0x'+a.hash.toString('hex'));
function messageCells(tx){
 const s=tx.raw.refs[0].beginParse(),input=s.loadBit()?s.loadRef():null;
 return {input,output:s.loadDict(Dictionary.Keys.Uint(15),Dictionary.Values.Cell())};
}
function nextPage(rows,cursor){
 if(rows.length<16)return null;
 const x=rows.at(-1)?.transaction_id;
 if(!x||String(x.lt)===cursor?.lt)throw Error('Refund pagination stalled');
 return {lt:String(x.lt),hash:x.hash};
}
// One history page per step. Never sends any message. Persist after every step.
export async function advanceRefundAudit(rpc,{registry,owners,pool},previous=null,now=Date.now()){
 const expected=String(pool.refund-pool.due);
 if(previous&&previous.registry!==registry.toRawString())throw Error('Refund registry changed');
 const state=structuredClone(previous??{registry:registry.toRawString(),transfers:{},cursor:null,phase:'outbound'});
 state.poolState=pool.state;state.due=String(pool.due);state.expected=expected;state.updatedAt=now;
 if(pool.state!==3){state.status='settlement-pending';state.retryAt=now+30000;return state;}
 delete state.retryAt;
 if(state.outboundExpected!==expected){
  state.phase='outbound';state.cursor=null;state.outboundExpected=expected;
 }
 const transfers=Object.values(state.transfers);
 const sent=()=>Object.values(state.transfers).reduce((s,t)=>s+BigInt(t.amount),0n);
 if(state.phase==='outbound'&&sent()!==BigInt(expected)){
  const rows=await rpc.transactions(registry,{limit:16,...state.cursor});
  for(const row of rows){
   const tx=parseTx(row);
   if(tx.address!==key(registry))throw Error('Wrong refund history account');
   if(!executed(tx)||!isRefundBatch(tx.inMessage))continue;
   for(const raw of messageCells(tx).output.values()){
    const m=loadMessage(raw.beginParse());
    if(m.info.type!=='internal'||m.info.bounced||!m.info.src.equals(registry)||!owners.has(m.info.dest.toRawString()))continue;
    const id=raw.hash().toString('hex');
    state.transfers[id]??={owner:m.info.dest.toRawString(),amount:String(m.info.value.coins),status:'pending',cursor:null,credited:'0'};
   }
  }
  state.cursor=nextPage(rows,state.cursor);
  if(sent()>BigInt(expected))throw Error('Refund history exceeds pool accounting');
  if(!state.cursor&&sent()!==BigInt(expected)){state.status='outbound-unverified';state.outbound=String(sent());state.retryAt=now+120000;return state;}
 }
 if(sent()===BigInt(expected))state.phase='inbound';
 if(state.phase==='inbound'){
  const next=Object.entries(state.transfers).find(([,t])=>t.status!=='credited'&&(!t.retryAt||t.retryAt<=now));
  if(next){
   const [hash,t]=next,owner=Address.parse(t.owner),rows=await rpc.transactions(owner,{limit:16,...t.cursor});
   for(const row of rows){
    const tx=parseTx(row);if(tx.address!==key(owner))throw Error('Wrong recipient history account');
    if(messageCells(tx).input?.hash().toString('hex')!==hash)continue;
    const m=tx.inMessage;
    if(m?.info.type!=='internal'||m.info.bounced||!m.info.src.equals(registry)||!m.info.dest.equals(owner)||String(m.info.value.coins)!==t.amount)throw Error('Refund message mismatch');
    const credit=tx.description.type==='generic'&&tx.description.creditPhase?.credit.coins;
    if(typeof credit==='bigint'&&credit>0n){t.status='credited';t.credited=String(credit);t.transaction=tx.hash().toString('hex');}
    break;
   }
   if(t.status!=='credited'){
    t.cursor=nextPage(rows,t.cursor);
    if(!t.cursor){t.status='unverified';t.retryAt=now+120000;}
   }
  }
 }
 state.outbound=String(sent());state.credited=String(Object.values(state.transfers).reduce((s,t)=>s+BigInt(t.credited),0n));
 state.status=state.phase==='inbound'&&Object.values(state.transfers).every(t=>t.status==='credited')?'confirmed':'checking';
 return state;
}
