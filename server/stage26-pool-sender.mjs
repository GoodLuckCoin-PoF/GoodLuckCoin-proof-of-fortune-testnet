import {Address,beginCell,external,storeMessage,contractAddress} from '@ton/core';
import {sign} from '@ton/crypto';
import {attemptInit,dict256,addrKey,keyAddr,op} from '../src/stage2-sdk.mjs';
export function poolEnvelope({registry,round,nonce,now,kind=0,owner=0n,body,secretKey}){
 const target=Address.parse(registry.toString());
 if(!Number.isSafeInteger(nonce)||nonce<0||nonce>=0xffffffff||!Number.isSafeInteger(round)||round<=0||kind<0||kind>5||secretKey?.length!==64)throw Error('Invalid pool envelope');
 const payload=beginCell().storeBuffer(target.hash).storeUint(round,32).storeUint(nonce,32).storeUint(now+90,32).storeUint(kind,8).storeUint(owner,256).storeRef(body).endCell();
 const signed=beginCell().storeBuffer(sign(payload.hash(),secretKey)).storeRef(payload).endCell();
 const message=external({to:target,body:signed});
 return {message,boc:beginCell().store(storeMessage(message)).endCell().toBoc(),bodyHash:signed.hash().toString('hex'),expiration:now+90,nonce};
}
export async function poolRoute(rpc,art,vault,registry,r,action){
 if(action.to.equals(registry))return {kind:0,owner:0n,body:action.body};
 if(action.to.equals(vault)){if(action.body.beginParse().loadUint(32)!==18)throw Error('Not a round-funded Vault operation');return {kind:2,owner:0n,body:action.body};}
 for(const [owner,c] of dict256(r.members)){
  const s=c.beginParse(),pk=s.loadUintBig(256),seq=s.loadUint(32),a=contractAddress(0,attemptInit(art,registry,keyAddr(owner),r.id,seq,pk));
  if(a.equals(action.to))return {kind:1,owner,body:action.body};
 }
 throw Error('Target is not canonical');
}
export function payoutEnvelope({vault,query,trace,now,secretKey}){
 const target=Address.parse(vault.toString());
 if(BigInt(query)<=0n||BigInt(query)>=1n<<64n||!/^[a-f0-9]{64}$/.test(trace)||secretKey?.length!==64)throw Error('Invalid payout envelope');
 const payload=beginCell().storeBuffer(target.hash).storeUint(BigInt(query),64).storeUint(now+90,32).storeBuffer(Buffer.from(trace,'hex')).endCell();
 const signed=beginCell().storeBuffer(sign(payload.hash(),secretKey)).storeRef(payload).endCell();
 return {boc:beginCell().store(storeMessage(external({to:target,body:signed}))).endCell().toBoc(),bodyHash:signed.hash().toString('hex'),expiration:now+90};
}
