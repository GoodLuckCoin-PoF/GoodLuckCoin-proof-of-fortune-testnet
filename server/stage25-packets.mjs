import {Address,beginCell,contractAddress} from '@ton/core';
import {addrKey,dict256,keyAddr,hex,attemptInit} from '../src/stage2-sdk.mjs';
import {vaultRounds,readCheckedRound} from './stage2-history.mjs';
import {readAttemptCell} from './stage25-read.mjs';
import {vrfVerify} from '../src/vrf.mjs';
export function packetCheck(owner,round,p){
 if(!p.proof||!p.output||!p.blockHash)return null;
 const alpha=beginCell().storeUint(0x474c4331,32).storeAddress(owner).storeUint(round,32).storeUint(p.seq,32).storeBuffer(Buffer.from(p.blockHash,'hex')).storeBuffer(Buffer.from(hex(p.pk),'hex')).endCell().hash();
 if(alpha.toString('hex')!==hex(p.seed))return false;
 try{return !!vrfVerify(Buffer.from(hex(p.pk),'hex'),alpha,Buffer.from(p.proof,'hex'),Buffer.from(p.output,'hex'));}catch{return false;}
}
export function createPacketReader(rpc,art,vault){
 let job=null;
 return async (round,owner)=>{
  const k=round+'/'+owner.toRawString();
  if(job){if(job.k===k)return job.promise;throw Error('Packet reader busy');}
  const promise=(async()=>{
   const v=await rpc.account(vault);
   if(v.state!=='active'||v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Vault unavailable');
   const chain=vaultRounds(v.data),rec=chain.records.get(round);
   if(!rec||round>chain.authorized)return null;
   const registry=keyAddr(rec.beginParse().loadUintBig(256));
   const {round:r}=await readCheckedRound(rpc,art,registry);
   if(r.id!==round)throw Error('Round mismatch');
   const m=dict256(r.members).get(addrKey(owner))?.beginParse();
   if(!m)return null;
   const pk=m.loadUintBig(256),seq=m.loadUint(32);
   const address=contractAddress(0,attemptInit(art,registry,owner,round,seq,pk));
   const a=await rpc.account(address);
   if(a.state==='uninitialized')return null;
   if(a.state!=='active'||a.code.hash().toString('hex')!==art.attempt.codeHash)throw Error('Attempt unavailable');
   const p=readAttemptCell(a.data,owner,round,pk,seq),sealed=dict256(r.verified).get(addrKey(owner));
   const accepted=!!sealed;
   if(accepted&&(p.stage!==11||!p.output||sealed.beginParse().loadBuffer(64).toString('hex')!==p.output))throw Error('Receipt mismatch');
   const proofValid=packetCheck(owner,round,p);
   if(accepted&&proofValid!==true)throw Error('Accepted proof failed independent verification');
   return {schema:'GLC-VRF-PACKET-V1',network:'testnet',vault:vault.toRawString(),registry:registry.toRawString(),round,owner:owner.toRawString(),attempt:address.toRawString(),stage:p.stage,accepted,proofValid,pk:hex(pk),seq,seed:p.stage>=2?hex(p.seed):null,blockHash:p.blockHash??null,proof:p.proof??null,output:p.output??null};
  })().finally(()=>{job=null});
  job={k,promise};return promise;
 };
}
export function attachment(res,name,data){
 if(!/^[a-z0-9.-]+\.json$/.test(name))throw Error('Bad filename');
 const body=JSON.stringify(data,null,2)+'\n';
 res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Content-Disposition':'attachment; filename="'+name+'"','Cache-Control':'no-store','Content-Length':Buffer.byteLength(body)});
 return res.end(body);
}
