// Run under flock; no mnemonic, wallet transfer or deployment operation.
import {Address,contractAddress} from '@ton/core';
import {keyPairFromSeed} from '@ton/crypto';
import {readFile,mkdir,stat} from 'node:fs/promises';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {fundedAction,readRoundRecord,roundProgressWitness,roundProgressReached} from '../server/stage27-funded-planner.mjs';
import {readCheckedRound} from '../server/stage2-history.mjs';
import {createMaintenancePlanner,queueDirectory} from '../server/stage25-maintenance.mjs';
import {exactReceipt,findTx,executed} from '../server/stage25-tx-receipt.mjs';
import {poolEnvelope,poolRoute,payoutEnvelope} from '../server/stage26-pool-sender.mjs';
import {ledgerSnapshot} from '../server/stage2-admin-ledger.mjs';
import {vaultInit,keyAddr,op} from '../src/stage2-sdk.mjs';
import {poolFromAccount,parsePool,canDispatch,dispatchAmount,reconciliationDecision,vaultOperator} from '../server/stage26-recovery.mjs';
import {writeAtomic} from './keeper-control.mjs';
const archiveOnly=process.argv.includes('--archives-only');
const root=process.env.GLC_STAGE26_CONTROL||'/var/lib/glc-stage27-keeper';
const dir=archiveOnly?root+'/archive-operator':root;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
let stopping=false;
process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const art=JSON.parse(await readFile('public/stage2-contracts.json','utf8'));
const vault=Address.parse(process.env.GLC_STAGE2_VAULT);
if(!/^[a-f0-9]{64}$/.test(art.operatorPublicKey||''))throw Error('Operator key missing');
if(!vault.equals(contractAddress(0,vaultInit(art,Address.parse(process.env.GLC_STAGE2_ADMIN),Address.parse(process.env.GLC_STAGE2_MASTER)))))throw Error('Wrong Vault');
const keyfile=process.env.GLC_STAGE26_OPERATOR_SEED_FILE;
if((await stat(keyfile)).mode&0o077)throw Error('Operator seed permissions must be 0600');
const seed=Buffer.from((await readFile(keyfile,'utf8')).trim(),'hex');
if(seed.length!==32)throw Error('Invalid seed');
const keys=keyPairFromSeed(seed);seed.fill(0);
const pub=keys.publicKey.toString('hex');
const rpc=createStage2Rpc(),maintenance=createMaintenancePlanner({dir:queueDirectory(vault),vault,art,rpc,kind:archiveOnly?'archive':'payout'});
await mkdir(dir,{recursive:true,mode:0o700});
let pending=null;try{pending=JSON.parse(await readFile(dir+'/pending.json','utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
if(pending&&(pending.vault!==vault.toRawString()||! /^[a-f0-9]{64}$/.test(pending.bodyHash)||!['pool','payout'].includes(pending.kind)||typeof pending.boc!=='string'))throw Error('Foreign or invalid pending journal');
async function persist(p){await writeAtomic(dir,'pending.json',p);pending=p;}
const mode=async (status,detail='',extra={})=>{await writeAtomic(dir,'status.json',{network:'testnet',vault:vault.toRawString(),operator:pub,wallet:null,mode:status,detail,updatedAt:new Date().toISOString(),pending:pending?{origin:pending.origin,description:pending.description,expiration:pending.expiration,bodyHash:pending.bodyHash}:null,...extra});};
async function pool(registry){
 return poolFromAccount(await rpc.account(registry),art);
}
function registryOf(snap,id){
 const rec=snap.rounds.get(id);if(!rec)throw Error('Missing canonical registry');
 return keyAddr(rec.beginParse().loadUintBig(256));
}
let scan=0;
const refunded=new Set();
async function plan(snap,now){
 if(archiveOnly){
  const job=await maintenance();if(!job)return null;
  const s=job.body.beginParse();if(s.loadUint(32)!==19)throw Error('Unexpected archive action');
  const id=s.loadUint(32),registry=registryOf(snap,id),{round}=await readCheckedRound(rpc,art,registry);
  const p=await pool(registry);
  if(p.state===3&&p.due===0n&&p.balance>=20000000n)return {registry,round,route:{kind:5,body:op(19).storeUint(s.loadUint(16),16).storeBuffer(s.loadBuffer(32)).endCell()},target:null,description:job.description};
  if(p.state===3&&p.balance<20000000n)console.warn('Archive requires sponsored gas:',id);
  return null;
 }

 let activeWindow=false,allowPayout=false;
 if(snap.summary.authorized!==snap.summary.finalized){
  const record=readRoundRecord(snap.rounds.get(snap.summary.authorized)),registry=record.address;
  let snapshot;
  try{snapshot=await readCheckedRound(rpc,art,registry);}catch(error){if(record.launch)return null;throw error;}
  const {round}=snapshot,p={...parsePool(round.gasPool),count:round.count,balance:snapshot.balance};
  const action=await fundedAction(rpc,art,vault,snap,record,snapshot,Math.floor(Date.now()/1000));
  if(action){
   const route=await poolRoute(rpc,art,vault,registry,round,action);
   const direct=route.kind===0&&route.body.beginParse().loadUint(32)===32;
   return {registry,round,p,route,target:direct?null:action.to,description:action.description,witness:route.kind===0?roundProgressWitness(route.body,snapshot):null};
  }
  activeWindow=round.phase<=1||(round.phase===2&&snapshot.election.stage<4);
  allowPayout=round.phase===0&&round.end-now>180;
 }
 if(allowPayout){
  const job=await maintenance();
  if(job){const s=job.body.beginParse();if(s.loadUint(32)!==11)throw Error('Unexpected payout action');return {payout:true,query:s.loadUintBig(64),trace:s.loadBuffer(32).toString('hex'),description:job.description};}
 }
 // Refunds first, without any Storage dependency. Newest + rotating older finalized pools.
 const ids=[...snap.rounds.keys()].filter(id=>id<=snap.summary.finalized).sort((a,b)=>b-a);
 const candidates=ids.length?(activeWindow?[...new Set([ids[0],ids[scan++%ids.length]])]:[...new Set([ids[0],...Array.from({length:Math.min(ids.length,4)},()=>ids[scan++%ids.length])])]):[];
 for(const id of candidates){
  if(refunded.has(id))continue;
  const registry=registryOf(snap,id),p=await pool(registry);
  if(p.state===3){refunded.add(id);continue;}
  const {round}=await readCheckedRound(rpc,art,registry);
  if(p.state===0)return {registry,round,route:{kind:0,body:op(15).endCell()},target:registry,description:'retry canonical finalize acknowledgement '+id};
  if(p.state===2||p.state===1){
   const route={kind:p.state===2?4:3,body:op(0).endCell()};
   if(!canDispatch(p,route)){console.warn('Refund requires sponsored gas:',id,'due:',String(p.due),'balance:',String(p.balance));continue;}
   return {registry,round,route,target:null,description:(p.state===2?'refund ':'seal ')+id};
  }
 }
 if(activeWindow)return null;
 const job=await maintenance();
 if(job){const s=job.body.beginParse();if(s.loadUint(32)!==11)throw Error('Unexpected payout action');return {payout:true,query:s.loadUintBig(64),trace:s.loadBuffer(32).toString('hex'),description:job.description};}
 return null;
}
while(!stopping){
 try{
  if(pending){
   const p=pending,origin=Address.parse(p.origin);
   let result;
   // Once a signed nonce is consumed AND the exact monotonic local operation
   // is no longer needed, history indexing latency must not hold up signatures.
   // Never infer a transfer or refund receipt from this shortcut.
   if(p.kind==='pool'&&p.witness){
    const snapshot=await readCheckedRound(rpc,art,origin),gas=parsePool(snapshot.round.gasPool);
    if(gas.operator===pub&&gas.nonce>p.nonce&&roundProgressReached(p.witness,snapshot)){
     console.log('confirmed canonical progress:',p.description);await persist(null);await mode('confirmed',p.description);continue;
    }
   }
   if(p.target)result=await exactReceipt(rpc,origin,Address.parse(p.target),p.bodyHash,p.payloadHash);
   else {const tx=await findTx(rpc,origin,t=>t.inMessage?.info.type==='external-in'&&t.inMessage.body.hash().toString('hex')===p.bodyHash);result={status:tx?(executed(tx.tx)?'confirmed':'failed'):'pending'};}
   let nonce,queryPending;
   if(result.status==='pending'){
    if(p.kind==='pool')nonce=(await pool(origin)).nonce;
    else {const a=await rpc.account(vault);if(a.state!=='active'||a.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Vault unavailable for reconciliation');queryPending=ledgerSnapshot(a.data).pending.has(BigInt(p.query));}
   }
   const decision=reconciliationDecision(p,{status:result.status,now:Math.floor(Date.now()/1000),nonce,queryPending});
   if(decision==='rebroadcast'){
    if(p.kind==='pool'&&nonce!==p.nonce){await mode('confirming',p.description);await wait(5000);continue;}
    await mode('confirming',p.description);await rpc.sendBoc(Buffer.from(p.boc,'base64'));await wait(8000);continue;
   }
   if(['wait','reconciliation-required'].includes(decision)){await mode(decision,p.description);await wait(5000);continue;}
   console.log(decision,p.description);await persist(null);await mode(decision,p.description);await wait(decision==='failed'?5000:250);continue;
  }
  const a=await rpc.account(vault);
  if(a.state!=='active'||a.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Vault not deployed or code mismatch');
  const cfg=vaultOperator(a.data);if(cfg.genesis!==art.operatorPublicKey||cfg.current!==pub)throw Error('Vault operator mismatch: confirm rotation before starting runner');
  const snap=ledgerSnapshot(a.data),now=Math.floor(Date.now()/1000),action=await plan(snap,now);
  if(!action){await mode('idle','No funded operation due',{chain:snap.summary});await wait(2000);continue;}
  let e,origin,target=null,payloadHash=null;
  if(action.payout){origin=vault;e=payoutEnvelope({vault,query:action.query,trace:action.trace,now:Math.floor(Date.now()/1000),secretKey:keys.secretKey});}
  else {
   origin=action.registry;const p=action.p??await pool(origin);
   if(p.operator!==pub){await mode('operator-rotation-required','Canonical round '+action.round.id+' requires admin key rotation',{round:action.round.id});await wait(30000);continue;}
   if(!canDispatch(p,action.route)){await mode('pool-budget','Insufficient actual registry balance',{round:action.round.id,balance:String(p.balance),total:String(p.total),due:String(p.due),required:String(action.route.kind===5||action.route.kind===3?20000000n:action.route.kind===4?p.due+60000000n:dispatchAmount(action.route)+70000000n+BigInt(p.count)*15000000n)});await wait(30000);continue;}
   e=poolEnvelope({registry:origin,round:action.round.id,nonce:p.nonce,now:Math.floor(Date.now()/1000),secretKey:keys.secretKey,...action.route});
   target=action.target?.toRawString()||null;payloadHash=action.route.body.hash().toString('hex');
  }
  if(stopping)break;
  await persist({vault:vault.toRawString(),origin:origin.toRawString(),target,payloadHash,bodyHash:e.bodyHash,expiration:e.expiration,description:action.description,...(action.witness?{witness:action.witness}:{}),kind:action.payout?'payout':'pool',...(action.payout?{query:String(action.query)}:{nonce:e.nonce}),boc:e.boc.toString('base64')});
  await mode('broadcasting',action.description);await rpc.sendBoc(e.boc);
 }catch(e){console.error('Stage26:',e.message);await mode(pending?'reconciliation-required':'waiting',e.message);await wait(5000);}
}
