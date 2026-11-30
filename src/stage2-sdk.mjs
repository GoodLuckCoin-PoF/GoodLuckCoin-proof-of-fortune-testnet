import {Address,beginCell,Cell,contractAddress,Dictionary,storeStateInit} from '@ton/core';
import {Buffer} from 'buffer';
export const NANO=1_000_000_000n;
export const hex=(n)=>n.toString(16).padStart(64,'0');
export const addrKey=a=>BigInt('0x'+Address.parse(a.toString()).hash.toString('hex'));
export const keyAddr=k=>new Address(0,Buffer.from(hex(k),'hex'));
export const op=n=>beginCell().storeUint(n,32);
export const dict256=c=>c?Dictionary.loadDirect(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell(),c):Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
export const dict16=c=>c?Dictionary.loadDirect(Dictionary.Keys.Uint(16),Dictionary.Values.Cell(),c):Dictionary.empty(Dictionary.Keys.Uint(16),Dictionary.Values.Cell());
export function roundWindow(id){
 if(!Number.isSafeInteger(id)||id<=0||id>3_000_000)throw Error('Bad round id');
 const start=id*1200;
 return {id,start,end:start+900};
}
export function scheduledRound(now=Math.floor(Date.now()/1000)){
 const id=Math.floor(now/1200);
 return {...roundWindow(id),next:now>=id*1200+300?id+1:id};
}
export function checkedCode(a){const c=Cell.fromBase64(a.codeBoc);if(c.hash().toString('hex')!==a.codeHash)throw Error('Unexpected contract code');return c;}
export function vaultInit(art,admin,master){
 const code=checkedCode(art.vault),rc=checkedCode(art.round),ac=checkedCode(art.attempt);
 const cb=beginCell().storeAddress(admin).storeAddress(master).storeAddress(null).storeBit(0).storeUint(100000000n,64).storeRef(rc).storeRef(ac);
 if(art.operatorPublicKey){if(!/^[a-f0-9]{64}$/.test(art.operatorPublicKey)||/^0+$/.test(art.operatorPublicKey))throw Error('Invalid operator key');cb.storeRef(beginCell().storeBuffer(Buffer.from(art.operatorPublicKey,'hex')).endCell());}
 const cfg=cb.endCell();
 const data=beginCell().storeUint(0,120).storeUint(0,120).storeUint(0,120).storeUint(0,64).storeRef(cfg).storeDict(null).storeDict(null).storeDict(null).storeUint(0,32).storeUint(0,32).storeUint(0,256).endCell();
 return {code,data};
}
export function roundInit(art,vault,id,parent){
 const code=checkedCode(art.round),{start,end}=roundWindow(id);let ac=checkedCode(art.attempt);
 if(art.operatorPublicKey){const ps=beginCell().storeBuffer(Buffer.from(art.operatorPublicKey,'hex')).storeUint(0,32).storeUint(0,2).storeUint(0,64).storeUint(0,64).storeUint(0,64).storeUint(0,64).storeDict(null).endCell();ac=beginCell().storeUint(0x474c5036,32).storeRef(ac).storeRef(ps).endCell();}
 const work=beginCell().storeUint(120,32).storeUint(0,16).storeUint(0,16).storeUint(0,16).storeUint(0,8).storeUint(parent,256).storeAddress(vault).storeDict(null).storeDict(null).storeDict(null).storeDict(null).storeUint(0,32).storeUint(parent,256).endCell();
 const data=beginCell().storeUint(id,32).storeUint(start,32).storeUint(end,32).storeUint(0,16).storeUint(0,16).storeUint(0,8).storeUint(0,32).storeUint(0,256).storeDict(null).storeDict(null).storeRef(ac).storeRef(work).endCell();
 return {code,data};
}
export function attemptInit(art,registry,owner,id,seq,pk){
 const empty=beginCell().endCell(),code=checkedCode(art.attempt);
 const data=beginCell().storeAddress(owner).storeUint(id,32).storeUint(0,8).storeUint(seq,32).storeUint(pk,256).storeUint(0,256).storeRef(empty).storeRef(empty).storeRef(beginCell().storeAddress(registry).endCell()).endCell();
 return {code,data};
}
export function tonConnectMessage(address,amount,body,init){
 return {address:Address.parse(address.toString()).toString({testOnly:true,bounceable:!init}),amount:amount.toString(),payload:body.toBoc().toString('base64'),...(init?{stateInit:beginCell().store(storeStateInit(init)).endCell().toBoc().toString('base64')}:{})};
}
export function readProfile(s){const luck=s.readNumber(),streak=s.readNumber(),silences=s.readNumber(),eligible=s.readNumber(),banned=s.readNumber()!==0,expiry=s.readNumber(),stake=s.readBigNumber(),earned=s.readBigNumber(),last=s.readNumber(),has=s.readNumber()!==0,event=s.readNumber(),active=s.readNumber(),pending=s.readBigNumber();return {luck,streak,silences,eligible,banned,expiry,stake,earned,last,has,event,active,pending};}
export function readChain(s){return {authorized:s.readNumber(),finalized:s.readNumber(),head:s.readBigNumber()};}
export function readRound(s){return {id:s.readNumber(),start:s.readNumber(),end:s.readNumber(),count:s.readNumber(),verifiedCount:s.readNumber(),phase:s.readNumber(),checkpoint:s.readNumber(),root:s.readBigNumber(),members:s.readCellOpt(),verified:s.readCellOpt(),attemptCode:s.readCell()};}
export function readElection(s){return {timeout:s.readNumber(),next:s.readNumber(),groups:s.readNumber(),processed:s.readNumber(),stage:s.readNumber(),head:s.readBigNumber(),groupsCell:s.readCellOpt(),epoch:s.readNumber(),base:s.readBigNumber()};}
export function readGroup(s){return {n:s.readNumber(),cursor:s.readNumber(),status:s.readNumber(),deadline:s.readNumber(),winner:s.readBigNumber(),signed:s.readBigNumber(),expected:s.readBigNumber(),queue:s.readCellOpt(),pool:s.readCellOpt(),parent:s.readBigNumber(),published:s.readBigNumber(),bag:s.readBigNumber()};}
export function readMember(s){return {pk:s.readBigNumber(),seq:s.readNumber(),attempt:s.readBigNumber(),accepted:s.readNumber()!==0};}
export function readAttempt(s){const stage=s.readNumber(),seq=s.readNumber(),pk=s.readBigNumber(),seed=s.readBigNumber(),payload=s.readCell();const p=payload.beginParse();return {stage,seq,pk,seed,...(stage>=2?{blockHash:p.loadBuffer(32).toString('hex')}:{}),...(stage>=3?{proof:p.loadRef().beginParse().loadBuffer(80).toString('hex'),output:p.loadRef().beginParse().loadBuffer(64).toString('hex')}:{})};}
export function readFees(s){return {count:s.readNumber(),verification:s.readBigNumber(),entry:s.readBigNumber(),protocol:s.readBigNumber(),minimum:s.readBigNumber()};}
export function allocationSeed(round){return beginCell().storeUint(0x474c4332,32).storeUint(round.id,32).storeUint(round.checkpoint,32).storeUint(round.root,256).storeBuffer(beginCell().storeMaybeRef(round.verified).endCell().hash()).endCell().hash();}
export function manifestCell(registry,id,index,base,signer,queue,pool,seed,roots,epoch,timeout){return beginCell().storeUint(0x504f4602,32).storeAddress(registry).storeUint(id,32).storeUint(index,16).storeUint(base,256).storeUint(signer,256).storeRef(beginCell().storeBuffer(seed).storeUint(epoch,32).storeUint(timeout,32).storeMaybeRef(queue).storeMaybeRef(pool).storeRef(roots).endCell()).endCell();}
export function publicationHash(parent,signed,authorization){return beginCell().storeUint(0x504f4601,32).storeUint(parent,256).storeUint(signed,256).storeRef(authorization).endCell().hash();}
export function depositBody(vault,amount,query,reserve=false){
 return op(0x0f8a7ea5).storeUint(query,64).storeCoins(amount).storeAddress(vault).storeAddress(null).storeBit(0).storeCoins(50_000_000n).storeBit(0).storeUint(reserve?0x474c4352:0,32).endCell();
}
export const registryAddress=(art,vault,id,parent)=>contractAddress(0,roundInit(art,vault,id,parent));
