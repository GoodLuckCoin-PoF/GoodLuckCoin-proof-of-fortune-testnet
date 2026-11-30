import {beginCell} from '@ton/core';
import {addrKey,keyAddr,allocationSeed,manifestCell} from '../src/stage2-sdk.mjs';
import {readStoredGroup} from './stage2-keeper.mjs';
// Compute the same getter values from the already code-checked account BOC.
// No extra RPC, and all group fields belong to one snapshot.
export function actionFees(count,verification=100000000n){
 const tier=BigInt(Math.floor(count/100));
 return {count,verification,entry:50000000n+tier*5000000n,protocol:10000000n+tier*1000000n,minimum:(10n+tier)*1000000000n};
}
export function actionGroup(registry,r,e,index,c,owner){
 const g=readStoredGroup(c,e.epoch,e.timeout);
 if(!g.pool.has(addrKey(owner)))return null;
 const order=[...g.queue.values()].map(x=>keyAddr(x.beginParse().loadUintBig(256)).toRawString());
 let expected=0n;const expectedByCursor=[];
 if(g.status===1){
  const queue=beginCell().storeDictDirect(g.queue).endCell(),pool=beginCell().storeDictDirect(g.pool).endCell(),seed=allocationSeed(r);
  for(let i=0;i<g.n;i++){
   const candidate=g.queue.get(i);if(!candidate)throw Error('Missing canonical candidate');
   const signer=candidate.beginParse().loadUintBig(256);
   expectedByCursor.push(BigInt('0x'+manifestCell(registry,r.id,index,e.base,signer,queue,pool,seed,g.roots,e.epoch,e.timeout).hash().toString('hex')));
  }
  expected=expectedByCursor[g.cursor];if(expected===undefined)throw Error('Invalid canonical cursor');
 }
 return {index,status:g.status,cursor:g.cursor,deadline:g.deadline,expected,expectedByCursor,winner:g.winner,signed:g.signed,published:g.published,bag:g.bag,order};
}
