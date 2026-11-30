import {Address} from '@ton/core';
import {readFile,readdir,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {ledgerSnapshot} from './stage2-admin-ledger.mjs';
import {keyAddr,op,hex,dict16} from '../src/stage2-sdk.mjs';
import {readCheckedRound} from './stage2-history.mjs';
import {readStoredGroup} from './stage2-keeper.mjs';
import {writeAtomic} from '../scripts/keeper-control.mjs';
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s)&&s!=='0'.repeat(64);
const uint=s=>typeof s==='string'&&/^\d{1,20}$/.test(s)&&BigInt(s)>0n&&BigInt(s)<(1n<<64n);
export const queueDirectory=vault=>(process.env.GLC_MAINTENANCE_ROOT||'/var/lib/glc-stage25-keeper/maintenance')+'/'+vault.hash.toString('hex');
export function jobName(j){
 if(j.type==='payout'&&uint(j.query))return 'p-'+j.query+'.json';
 if(j.type==='archive'&&hash(j.published))return 'a-'+j.published+'.json';
 throw Error('Bad maintenance job');
}
export async function writeJob(dir,j){
 await mkdir(dir,{recursive:true,mode:0o700});
 await writeAtomic(dir,jobName(j),j);
}
export async function readJobs(dir){
 let names;try{names=await readdir(dir);}catch(e){if(e.code==='ENOENT')return [];throw e;}
 return names.filter(n=>/^(p-\d{1,20}|a-[a-f0-9]{64})\.json$/.test(n)).sort();
}
export function validatePayoutJob(j,snap,now=Date.now()){
 if(!uint(j.query)||!hash(j.trace)||!Number.isSafeInteger(j.at)||j.at>now||now-j.at>15*60_000)return null;
 const c=snap.pending.get(BigInt(j.query));if(!c)return false;
 const p=c.beginParse(),kind=p.loadUint(8),owner=keyAddr(p.loadUintBig(256)).toRawString();p.loadUint(32);const amount=String(p.loadUintBig(120));
 if(kind<2||kind>4||kind!==j.kind||owner!==j.owner||amount!==j.amount)return null;
 return {kind,owner,amount};
}
export function archiveMatches(j,r,e){
 if(r.id!==j.round||r.phase!==2||e.stage!==4||!Number.isSafeInteger(j.index)||j.index<0||j.index>=e.next)return null;
 const c=dict16(e.groupsCell).get(j.index);if(!c)return null;
 const g=readStoredGroup(c,e.epoch,e.timeout);
 if(g.status!==2||hex(g.published)!==j.published)return null;
 if(g.bag!==0n)return hex(g.bag)===j.bagId?'done':'conflict';
 return 'ready';
}
export function createMaintenancePlanner({dir,vault,art,rpc,clock=Date.now,kind=null}){
 let lastScan=0,cursor=0;
 return async ()=>{
  if(clock()-lastScan<15_000)return null;lastScan=clock();
  const files=(await readJobs(dir)).filter(n=>kind==='archive'?n.startsWith('a-'):kind==='payout'?n.startsWith('p-'):true);if(!files.length)return null;
  const a=await rpc.account(vault);
  if(a.state!=='active'||a.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Maintenance Vault mismatch');
  const snap=ledgerSnapshot(a.data);
  for(let i=0;i<Math.min(files.length,8);i++){
   const file=files[cursor++%files.length],p=join(dir,file);
   let job;try{job=JSON.parse(await readFile(p,'utf8'));}catch(e){if(e.code==='ENOENT')continue;throw e;}
   if(job.vault!==vault.toRawString()||jobName(job)!==file)throw Error('Maintenance queue mismatch');
   if(job.type==='payout'){
    const valid=validatePayoutJob(job,snap,clock());
    if(valid===false){await rm(p,{force:true});continue;}
    if(!valid)continue;
    // Reward Luck cannot change while seasonal bonus is in progress.
    if(valid.kind===2&&snap.summary.authorized>snap.summary.finalized){
     const season=await rpc.get(vault,'get_season',[snap.summary.authorized]);
     if(![0,3].includes(season.readNumber()))continue;
    }
    return {to:vault,body:op(11).storeUint(BigInt(job.query),64).storeBuffer(Buffer.from(job.trace,'hex')).endCell(),value:100000000n,description:'reconcile payout '+job.query};
   }
   if(!hash(job.bagId)||!Number.isSafeInteger(job.at)||job.at>clock()||clock()-job.at>15*60_000||job.round>snap.summary.finalized)continue;
   const rec=snap.rounds.get(job.round);if(!rec)throw Error('Archive round not canonical');
   const address=keyAddr(rec.beginParse().loadUintBig(256));
   const {round:r,election:e}=await readCheckedRound(rpc,art,address);
   const check=archiveMatches(job,r,e);
   if(check==='conflict')throw Error('Conflicting canonical BagID');
   if(check==='done'){await rm(p,{force:true});continue;}
   if(check!=='ready')continue;
   return {to:vault,body:op(19).storeUint(job.round,32).storeUint(job.index,16).storeBuffer(Buffer.from(job.bagId,'hex')).endCell(),value:180000000n,description:'bind archive '+job.round+'/'+job.index};
  }
  return null;
 };
}
