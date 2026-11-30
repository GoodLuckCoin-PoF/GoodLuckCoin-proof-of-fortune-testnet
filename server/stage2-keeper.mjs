import {createVrfPreparation} from './stage25-vrf-auto.mjs';
const prepareVrf=createVrfPreparation();
import {Address,beginCell,contractAddress,internal,external,storeMessage,storeMessageRelaxed} from '@ton/core';
import {sign,mnemonicToPrivateKey,mnemonicValidate} from '@ton/crypto';
import {readFile,writeFile} from 'node:fs/promises';
import {createStage2Rpc} from './stage2-rpc.mjs';
import {roundWindow,roundInit,readChain,readRound,readElection,readProfile,dict16,dict256,addrKey,keyAddr,op} from '../src/stage2-sdk.mjs';
const V3R2='84dafa449f98a6987789ba232358072bc0f76dc4524002a5d0918b9a75d2d599';
export function readStoredGroup(c,epoch,timeout){
 const s=c.beginParse(),n=s.loadUint(8),cursor=s.loadUint(8);let status=s.loadUint(2),deadline=s.loadUint(32);
 const winner=s.loadUintBig(256),signed=s.loadUintBig(256),queue=s.loadDict(DictionaryKeysU16(),DictionaryValuesCell()),pool=s.loadDict(DictionaryKeysU256(),DictionaryValuesCell());
 const p=s.loadRef().beginParse();const parent=p.loadUintBig(256),published=p.loadUintBig(256),bag=p.loadUintBig(256),authorization=p.loadMaybeRef(),roots=p.loadMaybeRef();
 if(status===0&&epoch){status=1;deadline=epoch+timeout;}return{n,cursor,status,deadline,winner,signed,queue,pool,parent,published,bag,authorization,roots};
}
import {Dictionary} from '@ton/core';
const DictionaryKeysU16=()=>Dictionary.Keys.Uint(16),DictionaryKeysU256=()=>Dictionary.Keys.BigUint(256),DictionaryValuesCell=()=>Dictionary.Values.Cell();
export function planElection(r,e,now,head){
 if(r.phase===0)return now>=r.end?op(2).endCell():null;
 if(r.phase===1){if(head<r.checkpoint)return null;return op(head>=r.checkpoint+1600?16:3).endCell();}
 if(r.phase===3)return null;
 if(r.phase!==2)throw Error('Unexpected round phase');
 if(e.stage===0)return op(6).endCell();
 if(e.stage===1)return op(7).endCell();
 if(e.stage===2)return op(8).endCell();
 if(e.stage===3&&!e.epoch)return op(9).endCell();
 if(e.stage===3){
  const groups=dict16(e.groupsCell);
  const next=readStoredGroup(groups.get(e.next),e.epoch,e.timeout);
  if(next.status>=2)return op(14).endCell();
  for(const [i,c] of groups){const g=readStoredGroup(c,e.epoch,e.timeout);if(g.status===1&&now>=g.deadline)return op(10).storeUint(i,16).endCell();}
 }
 return null;
}
export function upcomingRound(now,finalized){
 const id=Math.floor(now/1200),candidates=[id,id+1];
 for(const id of candidates){const r=roundWindow(id);if(id>finalized&&now>=r.start-600&&now<r.end-600)return r;}
 return null;
}
export async function nextAction(rpc,art,vault,now=Math.floor(Date.now()/1000)){
 const chain=readChain(await rpc.get(vault,'get_chain',[],art.vault.codeHash));
 // Stage 2.6: an empty slot never triggers a keeper spend.
 if(chain.authorized===chain.finalized)return null;
 const rr=await rpc.get(vault,'get_round_record',[chain.authorized]);const address=keyAddr(rr.readBigNumber());rr.readNumber();rr.readNumber();const committed=rr.readNumber(),settled=rr.readNumber();
 const launchPending=(await rpc.get(vault,'get_launch_pending',[chain.authorized])).readBigNumber();
 if(launchPending!==0n){
  const account=await rpc.account(address);
  if(account.state!=='active')return null;
  if(account.code.hash().toString('hex')!==art.round.codeHash)throw Error('Unexpected registry code');
  const intent=await rpc.get(vault,'get_intent',[launchPending]);
  if(intent.readNumber()!==1)throw Error('Invalid initial admission');
  const owner=intent.readBigNumber();
  const current=readRound(await rpc.get(address,'get_round',[],art.round.codeHash));
  const member=dict256(current.members).get(owner);
  if(!member)return null;
  const record=member.beginParse();record.skip(256+32);
  if(record.loadUintBig(64)!==launchPending)throw Error('Initial grant mismatch');
  return {to:address,body:op(22).storeUint(owner,256).endCell(),value:180000000n,description:'retry initial grant ack'};
 }
 const r=readRound(await rpc.get(address,'get_round',[],art.round.codeHash)),e=readElection(await rpc.get(address,'get_election'));
 const head=r.phase===1?await rpc.head():0;
 const body=planElection(r,e,now,head);if(body)return{to:address,body,value:100000000n,description:'round '+r.id+' op '+body.beginParse().loadUint(32)};
 if(r.phase===0)return prepareVrf(rpc,art,address,r,now);
 if(r.phase!==3&&!(r.phase===2&&e.stage===4))return null;
 if(committed!==settled){
  const members=dict256(r.members),verified=dict256(r.verified),groups=dict16(e.groupsCell);
  const done=dict256((await rpc.get(vault,'get_round_outcomes',[r.id])).readCellOpt());
  const pendingRoot=(await rpc.get(vault,'get_pending')).readCellOpt();
  const pending=pendingRoot?Dictionary.loadDirect(Dictionary.Keys.BigUint(64),Dictionary.Values.Cell(),pendingRoot):Dictionary.empty(Dictionary.Keys.BigUint(64),Dictionary.Values.Cell());
  for(const [,c] of pending){const s=c.beginParse();const kind=s.loadUint(8),owner=s.loadUintBig(256),round=s.loadUint(32);if(kind===1&&round===r.id&&members.has(owner))return{to:address,body:op(22).storeUint(owner,256).endCell(),value:180000000n,description:'retry grant ack'};}
  const missed=Dictionary.empty(Dictionary.Keys.BigUint(256),Dictionary.Values.Cell());
  for(const [owner] of members){if(!done.has(owner)&&(r.phase===3||!verified.has(owner))){missed.set(owner,beginCell().endCell());if(missed.size===24)break;}}
  if(missed.size)return{to:address,body:op(23).storeDict(missed).endCell(),value:180000000n,description:'settle missed/cancelled batch'};
  for(const [idx,c] of groups){let g=readStoredGroup(c,e.epoch,e.timeout);if([...g.queue.values()].some(v=>!done.has(v.beginParse().loadUintBig(256))))return{to:address,body:op(20).storeUint(idx,16).endCell(),value:180000000n,description:'settle group '+idx};}
  throw Error('Unresolved admission count; inspect bounced grants');
 }
 if(r.id%100===0){const s=await rpc.get(vault,'get_season',[r.id]);const phase=s.readNumber();if(phase===1||phase===2)return{to:vault,body:op(18).storeUint(r.id,32).endCell(),value:100000000n,description:'season batch'};}
 return{to:address,body:op(15).endCell(),value:100000000n,description:'finalize chain head'};
}
export async function createKeeperSender(rpc,address,mnemonic){
 if(!await mnemonicValidate(mnemonic))throw Error('Invalid dedicated Testnet mnemonic');
 const keys=await mnemonicToPrivateKey(mnemonic);
 return async(action,beforeBroadcast)=>{
  // Dedicated V3R2 wallet only. No automatic spending from treasury or user wallets.
  const account=await rpc.account(address);
  if(account.state!=='active'||account.code.hash().toString('hex')!==V3R2)throw Error('Keeper must use active V3R2 Testnet wallet');
  const p=account.data.beginParse(),seq=p.loadUint(32),walletId=p.loadUint(32),pub=p.loadBuffer(32);if(!pub.equals(keys.publicKey))throw Error('Keeper public key mismatch');
  if(action.value>200000000n||action.value<=0n)throw Error('Keeper spending guard');
  if(account.balance<action.value+50000000n){
   const e=Error('Keeper low balance: '+account.balance+' / '+(action.value+50000000n)+' nanoTON');
   e.code='KEEPER_LOW_BALANCE';throw e;
  }
  const msg=internal({to:action.to,value:action.value,bounce:!action.init,body:action.body,...(action.init?{init:action.init}:{})});
  const expiration=Math.floor(Date.now()/1000)+90;
  const unsigned=beginCell().storeUint(walletId,32).storeUint(expiration,32).storeUint(seq,32).storeUint(3,8).storeRef(beginCell().store(storeMessageRelaxed(msg)).endCell()).endCell();
  const signed=beginCell().storeBuffer(sign(unsigned.hash(),keys.secretKey)).storeSlice(unsigned.beginParse()).endCell();
  const envelope=beginCell().store(storeMessage(external({to:address,body:signed}))).endCell();
  if(typeof beforeBroadcast!=='function')throw Error('Keeper journal callback required');
  await beforeBroadcast({seq,expiration,bodyHash:signed.hash().toString('hex'),payloadHash:action.body.hash().toString('hex')});
  await rpc.sendBoc(envelope.toBoc());
  const until=Date.now()+100000;
  while(Date.now()<until){await new Promise(r=>setTimeout(r,4000));const a=await rpc.account(address);if(a.data?.beginParse().loadUint(32)>seq)return;}
  throw Error('Keeper transaction not confirmed; stop, inspect before retry');
 };
}
