import {advanceRefundAudit} from '../server/stage27-auto-refunds.mjs';
import {parsePool} from '../server/stage26-recovery.mjs';
// Read-only chain worker: no signing key, no sendBoc. The keeper consumes typed receipts.
import {Address,contractAddress} from '@ton/core';
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {createHash} from 'node:crypto';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {ledgerSnapshot} from '../server/stage2-admin-ledger.mjs';
import {readCheckedRound} from '../server/stage2-history.mjs';
import {payoutEvidence} from '../server/stage25-payout-proof.mjs';
import {storageAdapter,publishArchive,exportBlock,verifyArchive} from '../server/stage2-archive.mjs';
import {readStoredGroup} from '../server/stage2-keeper.mjs';
import {queueDirectory,writeJob} from '../server/stage25-maintenance.mjs';
import {keyAddr,dict16,dict256,hex,vaultInit} from '../src/stage2-sdk.mjs';
import {writeAtomic} from './keeper-control.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const art=JSON.parse(await readFile('public/stage2-contracts.json')),vault=Address.parse(process.env.GLC_STAGE2_VAULT);
const expected=contractAddress(0,vaultInit(art,Address.parse(process.env.GLC_STAGE2_ADMIN),Address.parse(process.env.GLC_STAGE2_MASTER)));
if(!expected.equals(vault))throw Error('Worker Vault mismatch');
const rpc=createStage2Rpc(),dir=queueDirectory(vault),folder=resolve(process.env.GLC_ARCHIVE_DIR||'stage2-archives');
await mkdir(dir,{recursive:true,mode:0o700});
let cursor={payout:0,round:0,group:0,refund:0};
try{cursor=JSON.parse(await readFile(join(dir,'cursor.json')));cursor.refund??=0;for(const k of ['payout','round','group','refund'])if(!Number.isSafeInteger(cursor[k])||cursor[k]<0)throw Error('Bad cursor');}catch(e){if(e.code!=='ENOENT')throw e;}
const archiveEnabled=process.env.GLC_STORAGE_AUTOMATION==='1';
let storage,peer,archiveConfigError='';
const peerDir=resolve(process.env.GLC_STORAGE_PEER_DOWNLOAD_DIR||'/var/lib/glc-stage25-storage-peer/downloads');
if(archiveEnabled)try{
 storage=storageAdapter({endpoint:process.env.GLC_STORAGE_ENDPOINT,login:process.env.GLC_STORAGE_LOGIN,password:process.env.GLC_STORAGE_PASSWORD});
 peer=process.env.GLC_STORAGE_PEER_ENDPOINT?storageAdapter({endpoint:process.env.GLC_STORAGE_PEER_ENDPOINT,login:process.env.GLC_STORAGE_PEER_LOGIN,password:process.env.GLC_STORAGE_PEER_PASSWORD}):null;
 if(!peer||peer.endpoint===storage.endpoint||peerDir===folder||peerDir.startsWith(folder+'/')||folder.startsWith(peerDir+'/'))throw Error('Configure independent Storage daemon and download directory');
}catch(e){archiveConfigError=e.message;}
let stopping=false;process.on('SIGTERM',()=>stopping=true);process.on('SIGINT',()=>stopping=true);
const wait=ms=>new Promise(r=>setTimeout(r,ms));
const status={vault:vault.toRawString(),archiveEnabled,pendingPayouts:0,finalized:0,errors:[],payoutAt:0,archiveAt:0};
let writes=Promise.resolve();
function persistStatus(kind,error){
 status[kind+'At']=Date.now();
 status[kind+'Error']=error||'';
 status.errors=[status.payoutError,status.archiveError,status.refundError].filter(Boolean);
 const snapshot={...status,at:Date.now()},position={...cursor};
 writes=writes.catch(()=>{}).then(async()=>{await writeAtomic(dir,'cursor.json',position);await writeAtomic(dir,'status.json',snapshot);});
 return writes;
}
async function snapshot(){
 const a=await rpc.account(vault);if(a.state!=='active'||a.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Maintenance Vault not active');
 const snap=ledgerSnapshot(a.data);status.finalized=Math.max(status.finalized,snap.summary.finalized);return snap;
}
async function payoutTick(){
 const snap=await rpc.withPriority(5,snapshot);
 const pending=[...snap.pending].filter(([,c])=>c.beginParse().loadUint(8)>=2).sort(([x],[y])=>x<y?-1:1);
 status.pendingPayouts=pending.length;
 if(pending.length){
  const [query]=pending[cursor.payout++%pending.length];
  const evidence=await rpc.withPriority(5,()=>payoutEvidence(rpc,art,vault,query));
  if(evidence.status==='delivered')await writeJob(dir,{...evidence,type:'payout',vault:vault.toRawString(),at:Date.now()});
 }
}
async function archiveTick(){
 if(!archiveEnabled)return;
 if(archiveConfigError)throw Error(archiveConfigError);
 const snap=await snapshot();
 const rounds=[...snap.rounds].filter(([id])=>id<=snap.summary.finalized).sort(([a],[b])=>b-a);
 if(rounds.length&&archiveEnabled){
  const [id,rec]=rounds[cursor.round%2===0?0:Math.floor(cursor.round/2)%rounds.length];
  try{
   const address=keyAddr(rec.beginParse().loadUintBig(256)),{round:r,election:e}=await readCheckedRound(rpc,art,address);
   if(r.id!==id)throw Error('Canonical round mismatch');
   const groups=r.phase===2?[...dict16(e.groupsCell)].filter(([index,c])=>{const g=readStoredGroup(c,e.epoch,e.timeout);return index<e.next&&g.status===2&&g.published!==0n&&g.bag===0n;}):[];
   if(groups.length){
    const [index,c]=groups[cursor.group++%groups.length],g=readStoredGroup(c,e.epoch,e.timeout),published=hex(g.published);
    let receipt;
    try{
     receipt=JSON.parse(await readFile(join(folder,published+'.json.receipt.json')));
     const bytes=await readFile(join(folder,published+'.json'));
     if(receipt.published!==published||receipt.round!==id||receipt.index!==index||createHash('sha256').update(bytes).digest('hex')!==receipt.sha256)throw Error('Invalid archive receipt');
     verifyArchive(JSON.parse(bytes),published);await storage.verify(receipt.bagId);
    }catch(e){if(e.code!=='ENOENT')throw e;receipt=await publishArchive(await exportBlock(rpc,art,address,index),storage,folder);}
    if(await peer.downloadCheck(receipt,peerDir))await writeJob(dir,{type:'archive',vault:vault.toRawString(),round:id,index,published,bagId:receipt.bagId,at:Date.now()});else throw Error('Independent archive download pending: '+id+'/'+index);
   }
  }finally{cursor.round++;}
 }
}
const refundDir=join(dir,'refund-audit');await mkdir(refundDir,{recursive:true,mode:0o700});
async function refundTick(){
 const snap=await rpc.withPriority(-5,snapshot);
 const ids=[...snap.rounds].filter(([id])=>id<=snap.summary.finalized).sort(([a],[b])=>b-a);
 if(!ids.length)return;
 // Round-robin, favour newest while guaranteeing older rounds a turn.
 for(let i=0;i<Math.min(ids.length,20);i++){
  const [id,rec]=ids[cursor.refund%2===0?(cursor.refund++,0):Math.floor(cursor.refund++/2)%ids.length],file='round-'+id+'.json';
  let previous=null;try{previous=JSON.parse(await readFile(join(refundDir,file),'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;}
  if(previous?.status==='confirmed'||previous?.retryAt>Date.now())continue;
  const registry=keyAddr(rec.beginParse().loadUintBig(256));
  const {round}=await rpc.withPriority(-5,()=>readCheckedRound(rpc,art,registry));
  if(round.id!==id)throw Error('Refund round mismatch');
  const owners=new Set([...dict256(round.members).keys()].map(k=>keyAddr(k).toRawString()));
  const next=await rpc.withPriority(-5,()=>advanceRefundAudit(rpc,{registry,owners,pool:parsePool(round.gasPool)},previous));
  await writeAtomic(refundDir,file,{round:id,...next});
  status.refundAudit={round:id,state:next.status,expected:next.expected,outbound:next.outbound??'0',credited:next.credited??'0',due:next.due,at:next.updatedAt};
  if(next.status==='outbound-unverified')throw Error('Refund history incomplete, round '+id);
  return;
 }
}
async function loop(kind,fn,interval){
 do{
  let error='';
  try{await fn();}catch(e){error=kind+': '+e.message;console.warn('Maintenance:',error);}
  await persistStatus(kind,error);
  if(!process.argv.includes('--loop')||stopping)break;
  // Check termination regularly; no lost cursor on normal stop.
  for(let i=0;i<interval&&!stopping;i+=1000)await wait(1000);
 }while(!stopping);
}
await Promise.all([loop('payout',payoutTick,12000),loop('archive',archiveTick,45000),loop('refund',refundTick,25000)]);
