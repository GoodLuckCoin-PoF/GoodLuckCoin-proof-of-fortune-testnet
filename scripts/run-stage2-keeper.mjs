// Dedicated Stage 2.5 Testnet only; persist attempted sends before broadcast.
import {Address,contractAddress} from '@ton/core';
import {exactReceipt} from '../server/stage25-tx-receipt.mjs';
import {createMaintenancePlanner,queueDirectory} from '../server/stage25-maintenance.mjs';
import {readFile,mkdir} from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {createKeeperSender,nextAction} from '../server/stage2-keeper.mjs';
import {readChain,vaultInit,addrKey} from '../src/stage2-sdk.mjs';
import {utcDay,rollDay,reserve,reconciliation,readState,writeAtomic} from './keeper-control.mjs';
const DIR='/var/lib/glc-stage25-keeper/control';

const WALLET='0QDlCSfAau8U66O-jLhHV8cNm_xfA0LxdqTR2HGLV3lai8rJ';
const V3R2='84dafa449f98a6987789ba232358072bc0f76dc4524002a5d0918b9a75d2d599';
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const transient=e=>/^(Testnet RPC HTTP (429|5\d\d)|fetch failed)$/.test(e?.message||'')||e?.name==='TimeoutError'||e?.name==='AbortError'||e?.message==='RPC shared lock unavailable';
let stopping=false;
process.on('SIGTERM',()=>{stopping=true;});process.on('SIGINT',()=>{stopping=true;});
async function lock(){
 const child=spawn('/usr/bin/flock',['-n',DIR+'/runner.lock','/bin/sh','-c','printf ready; cat >/dev/null'],{stdio:['pipe','pipe','ignore']});
 await new Promise((resolve,reject)=>{let got='';child.stdout.on('data',b=>{got+=b;if(got.includes('ready'))resolve();});child.once('error',reject);child.once('exit',()=>reject(Error('Keeper already running or lock failed')));});
 child.once('exit',()=>{if(!stopping){console.error('Keeper lock lost');process.exit(78);}});
 return child;
}
async function main(){
 if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
 const vault=Address.parse(process.env.GLC_STAGE2_VAULT||'');
 const rpc=createStage2Rpc(),art=JSON.parse(await readFile('public/stage2-contracts.json','utf8'));
 if(art.operatorPublicKey)throw Error('Stage 2.6 requires wallet-free runner');
 const VAULT=vault.toRawString(),expected=contractAddress(0,vaultInit(art,Address.parse(process.env.GLC_STAGE2_ADMIN),Address.parse(process.env.GLC_STAGE2_MASTER)));
 if(!expected.equals(vault))throw Error('Wrong canonical Vault');
 const operator=(await rpc.get(vault,'keeper_key',[],art.vault.codeHash)).readBigNumber();
 if(operator!==addrKey(Address.parse(WALLET)))throw Error('Contract keeper role mismatch');
 const maintenance=createMaintenancePlanner({dir:queueDirectory(vault),vault,art,rpc});
 if(process.argv.includes('--dry-run')){const a=await nextAction(rpc,art,vault);console.log(a?.description||'Nothing due');return;}
 const wallet=Address.parse(process.env.GLC_KEEPER_WALLET||'');
 if(!wallet.equals(Address.parse(WALLET)))throw Error('Wrong dedicated keeper wallet');
 const cap=BigInt(process.env.GLC_KEEPER_DAILY_MAX_NANO||'30000000000');
 if(cap<200000000n||cap>100000000000n)throw Error('Invalid daily budget');
 await mkdir(DIR,{recursive:true,mode:0o700});
 const held=await lock();
 try{
 const send=await createKeeperSender(rpc,wallet,(await readFile(process.env.GLC_KEEPER_MNEMONIC_FILE,'utf8')).trim().split(/\s+/));
 let s=await readState(DIR),lastReport=0,lastLog=0,lastStatus='',balance=null,seq=null,lastChain=null,lastRead=0,lastBalance=0;
 const save=async n=>{await writeAtomic(DIR,'journal.json',n);s=n;};
 async function account(){
  const a=await rpc.account(wallet);
  if(a.state!=='active'||a.code?.hash().toString('hex')!==V3R2)throw Error('Invalid keeper account');
  balance=a.balance;lastBalance=Date.now();seq=a.data.beginParse().loadUint(32);return a;
 }
 async function status(mode,detail='',force=false){
  const key=mode+':'+detail;
  if(!force&&key===lastStatus&&Date.now()-lastReport<60000)return;
  const payload={network:'testnet',wallet:WALLET,vault:VAULT,updatedAt:new Date().toISOString(),mode,detail,balanceNano:balance===null?null:String(balance),seqno:seq,day:s.day,dailyGrossNano:s.gross,dailyCapNano:String(cap),pending:s.pending?{seq:s.pending.seq,target:s.pending.target,description:s.pending.description,expiration:s.pending.expiration}:null,chain:lastChain};
  await writeAtomic(DIR,'status.json',payload);
  if(key!==lastStatus||Date.now()-lastLog>=300000||force){console.log('Keeper status:',mode,detail,'balance nanoTON:',payload.balanceNano,'gross/day:',s.gross,'/',String(cap));lastLog=Date.now();}
  lastStatus=key;lastReport=Date.now();
 }
 async function fingerprint(to){
  const target=await rpc.account(to),ledger=to.equals(vault)?target:await rpc.account(vault);
  return [target.state,target.data?.hash().toString('hex'),ledger.state,ledger.data?.hash().toString('hex')].join(':');
 }
 async function sample(){
  await account();
  if(Date.now()-lastRead>=120000||!lastChain){
   const c=readChain(await rpc.get(vault,'get_chain',[],art.vault.codeHash));
   lastChain={authorized:c.authorized,finalized:c.finalized,head:c.head.toString(16)};lastRead=Date.now();
  }
 }
 while(!stopping){
  try{
   const n=rollDay(s);if(n!==s)await save(n);
   if(s.pending){
    await account();const p=s.pending;
    if(!p.bodyHash||p.vault!==VAULT){await status('reconciliation-required','Legacy or foreign journal needs operator inspection');await wait(60000);continue;}
    const receipt=await exactReceipt(rpc,wallet,Address.parse(p.target),p.bodyHash,p.payloadHash);
    if(receipt.status==='confirmed'&&seq>=p.seq+1){console.log('Keeper exact receipt confirmed:',p.description);await save({...s,pending:null});await status('confirmed',p.description,true);await wait(5000);continue;}
    if(receipt.status==='failed'&&seq>=p.seq+1){
     // Wallet and target receipt known. Replan from live state, not from a saved message; gross budget stays charged.
     await save({...s,pending:null});await status('failed-confirmed',p.description+': '+receipt.reason,true);await wait(60000);continue;
    }
    const expired=Date.now()/1000>p.expiration+30;
    await status(expired||seq>p.seq+1?'reconciliation-required':'confirming',p.description);
    // Absence in a bounded RPC scan is NOT proof of non-delivery.
    await wait(15000);continue;
   }
   if(Date.now()-lastBalance>=60000||balance===null||Date.now()-lastRead>=120000)await sample();
   let action=await nextAction(rpc,art,vault);
   if(process.env.GLC_KEEPER_DRAIN==='1'){
    const c=readChain(await rpc.get(vault,'get_chain',[],art.vault.codeHash));
    lastChain={authorized:c.authorized,finalized:c.finalized,head:c.head.toString(16)};lastRead=Date.now();
    if(c.authorized===c.finalized){await status('drained','Previous Vault finalized');await wait(15000);continue;}
    if(action&&/^(deploy round |authorize canonical round )/.test(action.description)){await status('draining','Awaiting previous round');await wait(15000);continue;}
   }
   action=action??await maintenance();
   if(stopping)break;
   if(!action){await status(balance<500000000n?'low-balance':'idle',balance<500000000n?'Top up dedicated Testnet keeper':'');await wait(15000);continue;}
   if(action.value<=0n||action.value>200000000n)throw Error('Keeper spending guard');
   if(BigInt(s.gross)+action.value>cap){await status('daily-budget','Waiting for next UTC day');await wait(60000);continue;}
   await account();
   if(balance<action.value+50000000n){await status('low-balance','Need '+String(action.value+50000000n)+' nanoTON for '+action.description);await wait(60000);continue;}
   const before='exact-receipt-v2';
   if(stopping)break;
   console.log(action.description,action.to.toString({testOnly:true}),String(action.value));
   try{
    await send(action,async ({seq,expiration,bodyHash,payloadHash})=>{
     if(stopping)throw Error('Stopping before broadcast');
     const p={seq,expiration,bodyHash,payloadHash,vault:VAULT,target:action.to.toRawString(),before,description:action.description,value:String(action.value)};
     const reserved=reserve(s,p,cap);if(!reserved)throw Error('Daily budget changed before broadcast');
     await save(reserved);
     await status('broadcasting',action.description,true);
    });
   }catch(e){
    if(s.pending){console.warn('Keeper send outcome requires reconciliation; no resubmit');continue;}
    if(stopping)break;
    if(e.code==='KEEPER_LOW_BALANCE'||transient(e)){await status(e.code==='KEEPER_LOW_BALANCE'?'low-balance':'rpc-wait','Pre-broadcast retry');await wait(60000);continue;}
    throw e;
   }
   if(!s.pending)throw Error('Keeper journal not recorded before broadcast');
   // Next loop observes the exact wallet and target message receipts.
  }catch(e){
   if(!transient(e))throw e;
   await status('rpc-wait','Temporary Testnet RPC issue');await wait(60000);
  }
 }
 }finally{stopping=true;held.stdin.end();}
}
main().catch(e=>{console.error('Keeper stopped safely:',e.message);process.exitCode=78;});
