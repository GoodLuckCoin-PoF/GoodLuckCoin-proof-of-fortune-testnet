import {TupleReader} from '@ton/core';
import {readAttempt} from '../src/stage2-sdk.mjs';
// Read-only short coalescing cache; never used for submissions or receipt reconciliation.
export function sharedReader(rpc,{ttl=3000,limit=64,clock=Date.now}={}){
 const cached=new Map(),jobs=new Map();
 const reader=Object.create(rpc);
 reader.account=async address=>{
  const key=address.toRawString(),c=cached.get(key);
  if(c&&clock()-c.at<ttl)return c.value;
  if(jobs.has(key))return jobs.get(key);
  const job=Promise.resolve().then(()=>rpc.account(address)).then(value=>{
   const prior=cached.get(key)?.value;
   const oldLt=prior?.lastTx?.lt,newLt=value.lastTx?.lt;
   if(oldLt!=null&&newLt!=null&&BigInt(newLt)<BigInt(oldLt))throw Error('RPC account snapshot regressed');
   if(prior?.state==='active'&&value.state==='uninitialized')throw Error('RPC returned uninitialized after active account');
   const at=clock(),observed={...value,observedAt:at};
   if(cached.size>=limit&&!cached.has(key))cached.delete(cached.keys().next().value);
   cached.set(key,{at,value:observed});return observed;
  }).finally(()=>jobs.delete(key));
  jobs.set(key,job);return job;
 };
 return reader;
}
export function readAttemptCell(data,owner,id,pk,seq){
 const p=data.beginParse(),o=p.loadAddress(),r=p.loadUint(32),stage=p.loadUint(8),s=p.loadUint(32),k=p.loadUintBig(256),seed=p.loadUintBig(256),payload=p.loadRef();
 p.loadRef();p.loadRef();p.endParse();
 if(!o.equals(owner)||r!==id||k!==pk||s!==seq||stage>11)throw Error('Attempt data mismatch');
 return readAttempt(new TupleReader([stage,s,k,seed].map(x=>({type:'int',value:BigInt(x)})).concat([{type:'cell',cell:payload}])));
}
