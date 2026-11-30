// Stage2 reference model. NO custody, on-chain settlement, or automatic signatures.
// Inputs must be a sealed, VRF-verified participant set and immutable luck snapshot.
import {Address,beginCell} from '@ton/core';
import {Buffer} from 'buffer';
import {orderedMembers} from './round-shuffle.mjs';
const MAX=1000, MAX_LUCK=3000, TWO256=1n<<256n;
const uint=(v,lo,hi,name)=>{if(!Number.isSafeInteger(v)||v<lo||v>hi)throw Error('Invalid '+name);return v};
const wallet=v=>{const a=Address.parse(v);if(a.workChain!==0)throw Error('Only workchain 0');return a.toRawString()};
const bytes=(x,n)=>{if(!(x instanceof Uint8Array)||x.length!==n)throw Error('Expected '+n+' bytes');return Buffer.from(x)};
export function groupSizes(count){
 uint(count,0,MAX,'membership');
 const sizes=[];while(count>19){sizes.push(10);count-=10}if(count)sizes.push(count);
 return sizes;
}
export function groupMembers(seed,addresses){
 const ordered=orderedMembers(seed,addresses);let cursor=0;
 return groupSizes(ordered.length).map(n=>{const g=ordered.slice(cursor,cursor+n);cursor+=n;return g});
}
// Common divisor K cancels when selecting within a block: 1000+luckMilli.
// Exactly 4x *weight* at 3000 vs zero, not a guarantee of winning.
export function weight(luckMilli){return 1000+uint(luckMilli,0,MAX_LUCK,'luck')}
// Exact discrete weighted draw without replacement. Each new draw uses its own
// domain-separated hash and rejection sampling, eliminating modulo bias.
export function candidateOrder(seed,blockIndex,members){
 const s=bytes(seed,32);uint(blockIndex,0,99,'block index');
 if(!Array.isArray(members)||members.length<1||members.length>19)throw Error('Invalid group size');
 let pool=members.map(m=>({wallet:wallet(m.wallet),w:weight(m.luckMilli),output:bytes(m.output,64)}))
  .sort((a,b)=>a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0);
 if(new Set(pool.map(m=>m.wallet)).size!==pool.length)throw Error('Duplicate wallet');
 // The draw commits all outputs and weights; records must already be fixed.
 let entropy=beginCell().storeUint(0x474c4357,32).storeBuffer(s).storeUint(blockIndex,16).endCell().hash();
 for(const p of pool)entropy=beginCell().storeBuffer(entropy).storeAddress(Address.parse(p.wallet)).storeUint(p.w,16).storeRef(beginCell().storeBuffer(p.output).endCell()).endCell().hash();
 const order=[];
 while(pool.length){
  const total=BigInt(pool.reduce((sum,p)=>sum+p.w,0));const limit=TWO256-TWO256%total;
  let nonce=0,x;
  do{
   if(nonce>0xffffffff)throw Error('Random sampling exhausted');
   const h=beginCell().storeUint(0x474c4344,32).storeBuffer(entropy).storeUint(order.length,16).storeUint(nonce++,32).endCell().hash();
   x=BigInt('0x'+h.toString('hex'));
  }while(x>=limit);
  let ticket=x%total;
  let index=0;while(ticket>=BigInt(pool[index].w)){ticket-=BigInt(pool[index].w);index++}
  order.push(pool[index].wallet);pool.splice(index,1);
 }
 return order;
}
export function initializeBlock(candidates,round,start,timeoutSeconds){
 uint(round,0,0xffffffff-129,'round');uint(start,0,Number.MAX_SAFE_INTEGER-86400,'start');uint(timeoutSeconds,1,86400,'timeout');
 if(!Array.isArray(candidates)||candidates.length<1||candidates.length>19)throw Error('Invalid candidates');
 const order=candidates.map(wallet);if(new Set(order).size!==order.length)throw Error('Duplicate wallet');
 return {round,order,cursor:0,timeoutSeconds,deadline:start+timeoutSeconds,phase:'signing',winner:null,silent:[]};
}
// Keeper/permissionless message must invoke on chain; no background timer in TVM.
export function advanceTimeout(block,now){
 if(block.phase!=='signing')throw Error('Block already settled');
 uint(now,0,Number.MAX_SAFE_INTEGER-86400,'time');
 if(now<block.deadline)throw Error('Deadline not reached');
 const silent=[...block.silent,block.order[block.cursor]],cursor=block.cursor+1;
 return {...block,cursor,silent,deadline:cursor===block.order.length?null:now+block.timeoutSeconds,
  phase:cursor===block.order.length?'unpublished':'signing'};
}
// Called only after independent verification of the signature over the authorized
// block commitment; does not verify a cryptographic signature itself.
export function acceptVerifiedSignature(block,signer,now){
 uint(now,0,Number.MAX_SAFE_INTEGER,'time');
 if(block.phase!=='signing'||now>=block.deadline||wallet(signer)!==block.order[block.cursor])throw Error('Not current live candidate');
 return {...block,phase:'signed',winner:wallet(signer),deadline:null};
}
export function silencePenalty(previous,round){
 uint(round,0,0xffffffff-129,'round'); uint(previous.silences,0,0xffffffff-1,'silences');
 uint(previous.eligibleFromRound,0,0xffffffff,'eligibility');
 if(typeof previous.requiresReverification!=='boolean')throw Error('Invalid reverification status');
 const count=previous.silences+1;
 // Exclude the next 128 scheduled rounds: r+1 ... r+128.
 return {...previous,silences:count,eligibleFromRound:Math.max(previous.eligibleFromRound,round+129),
  requiresReverification:previous.requiresReverification||count>=5};
}
export function payoutIntent(block){
 if(block.phase==='unpublished')return {publish:false,winner:null,rewardGLC:0,silent:[...block.silent]};
 if(block.phase==='signed')return {publish:true,winner:block.winner,rewardGLC:10,silent:[...block.silent]};
 throw Error('Block not settled');
}

// Integer thousandths of a luck point; updates applied exactly once by the
// future settlement contract. Half a thousandth rounds down in this model.
export function applyLuck(previous,event){
 const luck=uint(previous.luckMilli,0,MAX_LUCK,'luck');
 const streak=uint(previous.winStreak,0,4,'win streak');
 switch(event){
 case 'win':return {...previous,luckMilli:streak===4?0:Math.floor(luck/2),winStreak:streak===4?0:streak+1};
 case 'loss':return {...previous,luckMilli:Math.min(MAX_LUCK,luck+10),winStreak:0};
 case 'missed-declared-round':return {...previous,luckMilli:Math.max(0,luck-5),winStreak:0};
 case 'confirmed-withdrawal-5000plus':return {...previous,luckMilli:Math.floor(luck/2)};
 case 'seasonal-bonus':return {...previous,luckMilli:Math.min(MAX_LUCK,luck+20)};
 default:throw Error('Unknown luck event');
 }
}
