import {vrfVerify} from '../src/vrf.mjs';
import {contractAddress} from '@ton/core';
import {attemptInit,addrKey,keyAddr,dict256,op} from '../src/stage2-sdk.mjs';
// Round-robin bounded scan of canonical members. Never takes a user's private key.
// Call only for the sandbox/new-code vault; the live legacy verifier rejects these helper ops.
export function createVrfPreparation({maxReads=4,value=100000000n}={}){
 if(!Number.isInteger(maxReads)||maxReads<1||maxReads>16||value<80000000n||value>200000000n)throw Error('Bad VRF preparation budget');
 let cursor=0,roundId=0;const observed=new Map();
 return async (rpc,art,registry,r,now=Math.floor(Date.now()/1000))=>{
  if(r.phase!==0||now<r.start||now>=r.end)return null;
  if(roundId!==r.id){roundId=r.id;cursor=0;observed.clear();}
  const accepted=dict256(r.verified),members=[...dict256(r.members)].filter(([k])=>!accepted.has(k));
  if(!members.length)return null;
  let head=null;
  for(let i=0;i<Math.min(members.length,maxReads);i++){
   const [k,cell]=members[cursor++%members.length],p=cell.beginParse(),pk=p.loadUintBig(256),seq=p.loadUint(32);
   const owner=keyAddr(k),init=attemptInit(art,registry,owner,r.id,seq,pk),address=contractAddress(0,init);
   const a=await rpc.account(address);
   if(a.state==='uninitialized')return {to:address,body:op(1).storeUint(pk,256).endCell(),init,value,description:'VRF prepare round '+r.id};
   if(a.state!=='active'||a.code.hash().toString('hex')!==art.attempt.codeHash)throw Error('Unexpected VRF attempt account');
   const d=a.data.beginParse(),actualOwner=d.loadAddress(),actualId=d.loadUint(32),stage=d.loadUint(8),actualSeq=d.loadUint(32),actualPk=d.loadUintBig(256);
   if(!actualOwner.equals(owner)||actualId!==r.id||actualSeq!==seq||actualPk!==pk||stage>11)throw Error('Unexpected VRF attempt data');
   if(stage===0)return {to:address,body:op(1).storeUint(pk,256).endCell(),value,description:'VRF initialize round '+r.id};
   if(stage===1){
    head??=await rpc.head();
    if(head>=seq&&head<seq+1600)return {to:address,body:op(2).endCell(),value,description:'VRF bind canonical seed round '+r.id};
   }
   // Stage 2 still requires the owner. Do not fund a proof until work has been stable
   // for at least 40 seconds and the committed proof verifies independently.
   if(stage>=3){
    if(d.remainingBits!==256||d.remainingRefs!==3)continue;
    const seed=d.loadBuffer(32),payload=d.loadRef().beginParse(),work=d.loadRef();d.loadRef();d.endParse();
    const fingerprint=stage+':'+work.hash().toString('hex');
    const existing=observed.get(k);
    if(!existing||existing.fingerprint!==fingerprint){observed.set(k,{fingerprint,at:now,attempted:false});continue;}
    if(existing.attempted||now-existing.at<40||r.end-now<20)continue;
    if(payload.remainingBits!==256||payload.remainingRefs!==2)continue;
    payload.loadBuffer(32);const proof=payload.loadRef().beginParse(),output=payload.loadRef().beginParse();
    if(proof.remainingBits!==640||output.remainingBits!==512||proof.remainingRefs||output.remainingRefs)continue;
    if(!vrfVerify(Buffer.from(pk.toString(16).padStart(64,'0'),'hex'),seed,proof.loadBuffer(80),output.loadBuffer(64)))continue;
    existing.attempted=true;
    return {to:address,body:op(9).storeUint(stage,8).storeBuffer(work.hash()).endCell(),value:180000000n,description:'resume committed VRF round '+r.id};
   }
  }
  return null;
 };
}
