// Reproducible order, independent of submission time. Prototype for stage2;
// group sizes and eligibility are intentionally not inferred here.
import {Address,beginCell} from '@ton/core';
import {Buffer} from 'buffer';
export function orderedMembers(seed,addresses){
 if(!(seed instanceof Uint8Array)||seed.length!==32)throw Error('Expected 32-byte sealed round seed');
 if(!Array.isArray(addresses)||addresses.length>1000)throw Error('Invalid round membership');
 const seen=new Set();
 const items=addresses.map(input=>{
   const a=Address.parse(input);if(a.workChain!==0)throw Error('Only workchain 0');
   const wallet=a.toRawString();if(seen.has(wallet))throw Error('Duplicate wallet');
   seen.add(wallet);
   const key=beginCell().storeUint(0x474c4353,32).storeBuffer(Buffer.from(seed)).storeAddress(a).endCell().hash().toString('hex');
   return {wallet,key};
 });
 // Fixed-length ASCII hex ordering, explicit deterministic collision tie-break.
 items.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:a.wallet<b.wallet?-1:a.wallet>b.wallet?1:0);
 return items.map(x=>x.wallet);
}
