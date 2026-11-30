import {verifyPof} from './stage28-pof.mjs';
import {gasRecovery} from './stage27-gas-recovery.mjs';
import {parsePool} from './stage26-recovery.mjs';
import {queueDirectory} from './stage25-maintenance.mjs';
import {stateFreshness,receiptCache,preserveRound} from './stage27-ui-sync.mjs';
import {exactReceipt} from './stage25-tx-receipt.mjs';
import {createPacketReader,attachment} from './stage25-packets.mjs';
import {createMerkleReader} from './stage25-merkle.mjs';
import {actionFees,actionGroup} from './stage27-action-state.mjs';
import {dict256} from '../src/stage2-sdk.mjs';
import {ledgerSnapshot,ledgerView} from './stage2-admin-ledger.mjs';
import {timingSafeEqual as adminSafeEqual} from 'node:crypto';
import {historyReader,readCheckedRound} from './stage2-history.mjs';
import {sharedReader,readAttemptCell} from './stage25-read.mjs';
import http from 'node:http';
import {standardWalletPublicKey} from './ton.mjs';
import {Address,Cell,contractAddress,beginCell,loadTransaction} from '@ton/core';
import {readFile,stat} from 'node:fs/promises';
import path from 'node:path';
import {createStage2Rpc} from './stage2-rpc.mjs';
import {vaultInit,attemptInit,readChain,readProfile,readRound,readElection,readGroup,readMember,readFees,readAttempt,tonConnectMessage,dict16,addrKey,keyAddr,hex,op} from '../src/stage2-sdk.mjs';
import {nextAction,readStoredGroup} from './stage2-keeper.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet'||process.env.GLC_STAGE2_TOKEN_DECIMALS!=='9')throw Error('Stage2 requires Testnet and explicit 9-decimal test token configuration');
const art=JSON.parse(await readFile('public/stage2-contracts.json','utf8'));
const admin=Address.parse(process.env.GLC_STAGE2_ADMIN||''),master=Address.parse(process.env.GLC_STAGE2_MASTER||'');
if(admin.workChain!==0||master.workChain!==0)throw Error('workchain 0 required');
const init=vaultInit(art,admin,master),vault=contractAddress(0,init),rpc=createStage2Rpc({interactive:true});
const readRpc=sharedReader(rpc,{limit:512});
const origin=process.env.PUBLIC_ORIGIN||'http://localhost:3001',root=path.resolve('dist-stage2');
const raw=a=>a.toRawString();
let masterCache=null;const tokenCache=new Map();
async function checkMaster(){
 if(masterCache&&Date.now()-masterCache.at<600000)return masterCache;
 const s=await rpc.get(master,'get_jetton_data');s.readBigNumber();s.readBigNumber();s.readCell();s.readCell();const walletCode=s.readCell();
 masterCache={at:Date.now(),walletCode};return masterCache;
}
async function tokenWallet(owner){const k=raw(owner),cached=tokenCache.get(k);if(cached&&Date.now()-cached.at<600000)return cached.address;await checkMaster();const s=await rpc.get(master,'get_wallet_address',[owner]);const address=s.readAddress();if(tokenCache.size>=100)tokenCache.delete(tokenCache.keys().next().value);tokenCache.set(k,{at:Date.now(),address});return address;}
function configFromData(data){const p=data.beginParse().loadRef().beginParse();const a=p.loadAddress(),m=p.loadAddress(),w=p.loadMaybeAddress(),paused=p.loadBit();if(!a.equals(admin)||!m.equals(master))throw Error('Vault config mismatch');const verificationFee=p.remainingBits===64?p.loadUintBig(64):undefined;if(p.remainingBits!==0||verificationFee!==undefined&&verificationFee>100000000000n)throw Error('Invalid verification fee config');p.loadRef();p.loadRef();const k=p.remainingRefs?p.loadRef().beginParse():null,pub=k?k.loadBuffer(32).toString('hex'):null,current=k?.remainingBits?k.loadBuffer(32).toString('hex'):pub;k?.endParse();if(pub!==(art.operatorPublicKey||null))throw Error('Operator key config mismatch');return {bound:w,paused,verificationFee,operator:current};}
const clean=(x)=>JSON.stringify(x,(_,v)=>typeof v==='bigint'?v.toString():v);
const memo=new Map(),inFlight=new Map(),profileJobs=new Map(),acceptedAttempts=new Map();let concurrent=0;
let tokenJob=null;const tokenRetry=new Map();
function warmToken(owner){
 const k=raw(owner);if(tokenCache.has(k)||tokenJob||Date.now()-(tokenRetry.get(k)||0)<15000)return;
 if(tokenRetry.size>=100)tokenRetry.delete(tokenRetry.keys().next().value);tokenRetry.set(k,Date.now());
 tokenJob=tokenWallet(owner).catch(e=>console.warn('Token wallet:',e.message)).finally(()=>{tokenJob=null;});
}
function saveState(key,data){
 if(memo.size>=256&&!memo.has(key))memo.delete(memo.keys().next().value);
 memo.set(key,{at:Date.now(),data});
}
async function refreshState(owner,urgent=false){
 const cacheKey=raw(owner),cached=memo.get(cacheKey);if(cached&&Date.now()-cached.at<(urgent?800:1000))return cached.data;
 if(inFlight.has(cacheKey))return inFlight.get(cacheKey);
 if(concurrent>=8)throw Error('Busy');
 concurrent++;let early;
 const profileReady=new Promise(resolve=>{early=resolve});profileJobs.set(cacheKey,profileReady);
 const job=rpc.withPriority(urgent?10:6,async()=>{
  const v=await readRpc.account(vault);const data={network:'testnet',vault:raw(vault),admin:raw(admin),master:raw(master),owner:raw(owner),deployed:v.state==='active',config:null,ownerJetton:null,profile:null,chain:null,round:null,fees:null,member:null,attempt:null,group:null};
  const isAdmin=owner.equals(admin);
  data.snapshotAt=data.profileSnapshotAt=v.observedAt??Date.now()-3000;
  if(v.state==='frozen')throw Error('Vault frozen');
  if(v.state==='uninitialized'){if(isAdmin)data.deploy=tonConnectMessage(vault,300000000n,beginCell().endCell(),init);return data;}
  if(v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Wrong vault code');
  const cfg=configFromData(v.data);data.config={bound:cfg.bound?raw(cfg.bound):null,paused:cfg.paused,verificationFee:cfg.verificationFee,poolContribution:art.operatorPublicKey?2500000000n:0n,operator:cfg.operator};data.reserve=v.data.beginParse().loadUintBig(120);
  if(isAdmin&&!cfg.bound){const w=await tokenWallet(vault);data.bind=tonConnectMessage(vault,100000000n,op(1).storeAddress(w).endCell());}
  if(cfg.bound){const w=tokenCache.get(cacheKey)?.address;if(w)data.ownerJetton=raw(w);}
  const snap=ledgerSnapshot(v.data);
const ps=snap.profiles.get(addrKey(owner))?.beginParse();
data.profile=ps?{
luck:ps.loadUint(16),streak:ps.loadUint(8),
silences:ps.loadUint(32),eligible:ps.loadUint(32),
banned:ps.loadBit(),expiry:ps.loadUint(32),
stake:ps.loadUintBig(120),earned:ps.loadUintBig(120),
last:ps.loadUint(32),has:ps.loadBit(),event:ps.loadUint(8),
active:ps.loadUint(32),pending:ps.loadUintBig(64)
}:{
luck:0,streak:0,silences:0,eligible:0,banned:false,
expiry:0,stake:0n,earned:0n,last:0,has:false,
event:0,active:0,pending:0n
};
  data.profile.withdrawDay=ps?.remainingBits===152?ps.loadUint(32):0;data.profile.withdrawUsed=ps?.remainingBits===120?ps.loadUintBig(120):0n;
  data.chain={
authorized:snap.summary.authorized,
finalized:snap.summary.finalized,
head:BigInt('0x'+snap.summary.head)
};
  if(!data.chain.authorized||data.chain.authorized===data.chain.finalized)return data;
  const base=preserveRound(cached?.data,{...data,incomplete:true});
  // The independently validated Vault profile is available even if a registry
  // or Attempt read is delayed by the RPC provider. No actions from partial state.
  if(!cached||!stateFreshness(cached.data).profileFresh||clean(cached.data.profile)!==clean(data.profile)||clean(cached.data.chain)!==clean(data.chain)){
   saveState(cacheKey,base);early(base);
  }
  let fallback=base;
  try{
  const id=data.chain.authorized;const record=snap.rounds.get(id);
if(!record)throw Error('Missing round record');
const registry=keyAddr(record.beginParse().loadUintBig(256));
// Launch can be visible at the Vault before the registry receives the StateInit.
// Do not return a stale/503 state or allow a second launch during this gap.
const launch=record.beginParse();launch.skip(256+32+32+16+16+2+64+32);
launch.loadMaybeRef();launch.loadMaybeRef();
if(launch.remainingBits===64&&launch.loadUintBig(64)!==0n){data.launchPending=true;return data;}

  const roundSnapshot=await readCheckedRound(readRpc,art,registry);const r=roundSnapshot.round;
  data.roundSnapshotAt=roundSnapshot.observedAt??Date.now()-3000;
  if(r.id!==id)throw Error('Round mismatch');
  data.round={id:r.id,start:r.start,end:r.end,count:r.count,verifiedCount:r.verifiedCount,phase:r.phase,checkpoint:r.checkpoint,address:raw(registry)};
  if(r.gasPool){const g=parsePool(r.gasPool);data.round.pool={state:g.state,total:g.total,gross:g.gross,refund:g.refund,due:g.due,operator:g.operator,balance:roundSnapshot.balance};}
  const election=r.phase===2?roundSnapshot.election:null;
  if(election)data.round.election={stage:election.stage,next:election.next,groups:election.groups,epoch:election.epoch,timeout:election.timeout,head:election.head};
  const fp=record.beginParse();
  fp.skip(320);
  const feeCount=fp.loadUint(16);
  data.fees=actionFees(feeCount,cfg.verificationFee);
  const rec=dict256(r.members).get(addrKey(owner))?.beginParse();
  const m=rec?{pk:rec.loadUintBig(256),seq:rec.loadUint(32),attempt:0n,accepted:dict256(r.verified).has(addrKey(owner))}:{pk:0n,seq:0,attempt:0n,accepted:false};
  if(rec)m.attempt=addrKey(contractAddress(0,attemptInit(art,registry,owner,id,m.seq,m.pk)));data.member=m;
  if(m.accepted&&r.phase===2){
   const e=election;
   for(const [index,c] of dict16(e.groupsCell)){
    const group=actionGroup(registry,r,e,index,c,owner);if(group){data.group=group;break;}
   }
  }
  if(m.pk){
   const ia=attemptInit(art,registry,owner,id,m.seq,m.pk),attempt=contractAddress(0,ia);if(addrKey(attempt)!==m.attempt)throw Error('Attempt address mismatch');
   const attemptKey=raw(attempt),cachedAttempt=m.accepted?acceptedAttempts.get(attemptKey):null;
   if(cachedAttempt){data.attempt=cachedAttempt;data.attemptSnapshotAt=data.roundSnapshotAt;}
   else{
    // Registry is already checked: admission and signing do not need an Attempt RPC.
    const previous=cached?.data;
    const same=previous?.round?.id===r.id&&previous?.attempt?.address===attemptKey;
    const intermediate={...data,incomplete:true,attempt:same?previous.attempt:null,attemptSnapshotAt:same?previous.attemptSnapshotAt:undefined};
    fallback=intermediate;saveState(cacheKey,intermediate);early(intermediate);
    let a;
    try{a=await readRpc.account(attempt);}catch(e){console.warn('Attempt state:',e.message);return intermediate;}
    data.attemptSnapshotAt=a.observedAt??Date.now()-3000;
    if(a.state==='active'){
     if(a.code.hash().toString('hex')!==art.attempt.codeHash)throw Error('Attempt code mismatch');
     data.attempt={...readAttemptCell(a.data,owner,id,m.pk,m.seq),address:attemptKey,deployed:true};
     if(m.accepted&&data.attempt.stage===11){if(acceptedAttempts.size>=128)acceptedAttempts.delete(acceptedAttempts.keys().next().value);acceptedAttempts.set(attemptKey,data.attempt);}
    }
    else if(a.state==='uninitialized')data.attempt={stage:0,address:attemptKey,deployed:false,init:tonConnectMessage(attempt,500000000n,op(1).storeUint(m.pk,256).endCell(),ia)};
    else throw Error('Attempt frozen');
   }
  }
  return data;
  }catch(e){console.warn('Round state:',e.message);return fallback;}
 }).then(data=>{saveState(cacheKey,data);early(data);return data;}).catch(e=>{early(null);throw e;}).finally(()=>{inFlight.delete(cacheKey);profileJobs.delete(cacheKey);concurrent--;if(memo.get(cacheKey)?.data.config?.bound)warmToken(owner);});
 inFlight.set(cacheKey,job);return job;
}
async function state(owner,urgent=false){
 const key=raw(owner),c=memo.get(key);
 const decorate=d=>({...d,...stateFreshness(d)});
 if(c&&stateFreshness(c.data).profileFresh){
  const interval=urgent?1500:c.data.incomplete?2500:c.data.round?3000:4000;
  if(Date.now()-c.at>=interval&&!inFlight.has(key)&&concurrent<8)
   void refreshState(owner,urgent).catch(e=>console.warn('State background:',e.message));
  return decorate(c.data);
 }
 try{
  const job=refreshState(owner,urgent),early=profileJobs.get(key);
  if(early){
   const d=await Promise.race([job,early]);if(d){void job.catch(e=>console.warn('State background:',e.message));return decorate(d);}
  }
  return decorate(await job);
 }catch(e){
  console.warn('State refresh:',e.message);
  const latest=memo.get(key);
  if(latest&&Date.now()-latest.at<900000)return {...decorate(latest.data),stale:true};
  throw e;
 }
}

const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json','.png':'image/png','.svg':'image/svg+xml','.webp':'image/webp'};
function json(res,code,body){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(clean(body));}
let keyBusy=false;
let keeperBusy=false;
const cachedReceipt=receiptCache();
async function receipt(owner,hash,target,payload){return rpc.withPriority(4,()=>exactReceipt(rpc,owner,target,hash,payload));}
const history=historyReader(readRpc,art,vault,true);
const blockMerkle=createMerkleReader(readRpc,art,vault);
const vrfPacket=createPacketReader(readRpc,art,vault);
const historyPages=new Map(),historyJobs=new Map();
async function historyPage(before){
 const key=before??0,c=historyPages.get(key);
 if(c&&Date.now()-c.at<30000)return c.data;
 if(!historyJobs.has(key)&&historyJobs.size<1){
  const job=history(before).then(data=>{data.snapshotAt=Date.now();if(historyPages.size>=32)historyPages.delete(historyPages.keys().next().value);historyPages.set(key,{at:Date.now(),data});return data;}).finally(()=>historyJobs.delete(key));
  historyJobs.set(key,job);
 }
 const job=historyJobs.get(key);
 if(c){void job?.catch(e=>console.warn('History background:',e.message));return {...c.data,stale:true};}
 if(!job)throw Error('History busy');return job;
}
let adminLedgerBusy=false,adminLedgerCache=null,adminLedgerAt=0;
const server=http.createServer(async(req,res)=>{
 res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; connect-src 'self' https:; object-src 'none'; base-uri 'none'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org https://t.me");
 try{
  if(req.method!=='GET')return json(res,405,{error:'GET only'});
  const u=new URL(req.url,origin);
  if(u.pathname==='/api/stage2/version')return json(res,200,{release:'stage28-pof-1',vault:raw(vault)});
  if(u.pathname==='/healthz')return json(res,200,{ok:true,mode:'stage2-testnet',vault:raw(vault)});
  if(u.pathname==='/tonconnect-manifest.json')return json(res,200,{url:origin,name:'GLC Stage2 Testnet',iconUrl:origin+'/icon.png'});
  if(u.pathname==='/api/stage2/wallet-key'){
   const a=u.searchParams.get('owner')||'';
   if(!/^0:[a-f0-9]{64}$/.test(a))return json(res,400,{error:'Bad address'});
   if(keyBusy||concurrent>1||keeperBusy)return json(res,429,{error:'Busy'});
   keyBusy=true;
   try{
    const account=await rpc.account(Address.parse(a));
    if(account.state==='uninitialized')return json(res,409,{error:'Wallet inactive'});
    if(account.state!=='active')return json(res,409,{error:'Wallet unavailable'});
    const key=standardWalletPublicKey(account);
    if(!key)return json(res,409,{error:'Unsupported wallet'});
    return json(res,200,{network:'testnet',wallet:a,key:key.toString('hex')});
   }finally{keyBusy=false;}
  }
  if(u.pathname==='/api/stage2/archive'){
   const h=u.searchParams.get('hash')||'';
   if(!/^[a-f0-9]{64}$/.test(h))return json(res,400,{error:'Bad hash'});
   const f=path.resolve('stage2-archives',h+'.json');
   const info=await stat(f).catch(()=>null);
   if(!info?.isFile()||info.size>4194304)return json(res,404,{error:'Archive not exported'});
   const data=await readFile(f);
   if(data.length>4194304)return json(res,404,{error:'Archive too large'});
   const archive=JSON.parse(data.toString('utf8'));
   try{verifyPof(archive,h);}catch{return json(res,503,{error:'Archive mismatch'});}
   res.setHeader('Content-Disposition','attachment; filename="glc-'+h+'.json"');
   res.writeHead(200,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'public, max-age=300'});
   return res.end(data);
  }
  if(u.pathname==='/api/stage2/admin-ledger'){
   const k=process.env.GLC_STAGE2_ADMIN_READ_KEY||'',provided=req.headers['x-glc-admin-read'];
   if(!/^[a-f0-9]{64}$/.test(k)||typeof provided!=='string'||!/^[a-f0-9]{64}$/.test(provided)||!adminSafeEqual(Buffer.from(k),Buffer.from(provided)))return json(res,401,{error:'Unauthorized'});
   const wallets=(u.searchParams.get('wallets')||'').split(',').filter(Boolean),off=u.searchParams.get('offset')||'0';
   if(wallets.length>25||wallets.some(w=>!/^0:[a-f0-9]{64}$/.test(w))||!/^\d{1,6}$/.test(off)||Number(off)>100000)return json(res,400,{error:'Bad query'});
   if(adminLedgerBusy&&adminLedgerCache)return json(res,200,{...ledgerView(adminLedgerCache,wallets,Number(off)),vault:raw(vault),snapshotAt:adminLedgerAt,stale:true});
   if(adminLedgerBusy)return json(res,429,{error:'Busy'});
   adminLedgerBusy=true;
   try{
    if(!adminLedgerCache||Date.now()-adminLedgerAt>30000){
     const v=await readRpc.account(vault);
    if(v.state!=='active'||v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Vault unavailable');
     adminLedgerCache=ledgerSnapshot(v.data);adminLedgerAt=Date.now();
    }
    return json(res,200,{...ledgerView(adminLedgerCache,wallets,Number(off)),vault:raw(vault),snapshotAt:adminLedgerAt});
   }finally{adminLedgerBusy=false}
  }
  if(u.pathname==='/api/stage2/state'){
   const a=u.searchParams.get('owner')||'';if(a.length>100)return json(res,400,{error:'Bad address'});const owner=Address.parse(a);if(owner.workChain!==0)return json(res,400,{error:'Bad workchain'});
   return json(res,200,{...await state(owner,u.searchParams.get("urgent")==="1"),serverAt:Date.now()});
  }
  if(u.pathname==='/api/stage2/receipt'){
   const hash=u.searchParams.get('hash')||'',payload=u.searchParams.get('payload')||'';
   if(!/^[a-f0-9]{64}$/.test(hash)||!(/^[a-f0-9]{64}$/.test(payload)))return json(res,400,{error:'Bad hash'});
   const owner=Address.parse(u.searchParams.get('owner')||''),target=Address.parse(u.searchParams.get('target')||'');
   if(owner.workChain!==0||target.workChain!==0)return json(res,400,{error:'Bad workchain'});
   const result=await cachedReceipt([raw(owner),raw(target),hash,payload].join(':'),()=>receipt(owner,hash,target,payload));
   return result?json(res,200,result):json(res,429,{error:'Busy'});
  }
  if(u.pathname==='/api/stage2/vrf-packet'){
   const r=u.searchParams.get('round')||'',o=u.searchParams.get('owner')||'';
   if(!/^\d{1,10}$/.test(r)||Number(r)<1||Number(r)>4294967295||!/^0:[a-f0-9]{64}$/.test(o)||u.searchParams.get('vault')!==raw(vault))return json(res,400,{error:'Bad packet request'});
   const d=await vrfPacket(Number(r),Address.parse(o));
   if(!d)return json(res,404,{error:'VRF attempt not found'});
   if(u.searchParams.get('download')==='1')return attachment(res,'glc-vrf-'+r+'-'+o.slice(2)+'.json',d);
   return json(res,200,d);
  }
  if(u.pathname==='/api/stage2/block-merkle'){
   const round=u.searchParams.get('round')||'',index=u.searchParams.get('index')||'',hash=u.searchParams.get('hash')||'';
   if(!/^\d{1,10}$/.test(round)||Number(round)<1||Number(round)>4294967295||!/^\d{1,2}$/.test(index)||Number(index)>99||!/^[a-f0-9]{64}$/.test(hash))return json(res,400,{error:'Bad block'});
   const selected=u.searchParams.get('vault');
   if(selected&&selected!==raw(vault))return json(res,409,{error:'Wrong vault'});
   const d=await blockMerkle(Number(round),Number(index),hash);
   const download=u.searchParams.get('download');
   if(download==='archive')return attachment(res,'glc-'+hash+'.json',d.archive);
   if(download==='merkle')return attachment(res,'glc-merkle-'+hash+'.json',d);
   if(download==='packet'){
    const owner=u.searchParams.get('owner')||'';if(!/^0:[a-f0-9]{64}$/.test(owner))return json(res,400,{error:'Bad owner'});
    const packet=d.archive.proofs.find(p=>p.owner===owner);if(!packet)return json(res,404,{error:'Member not found'});
    return attachment(res,'glc-vrf-'+round+'-'+owner.slice(2)+'.json',{schema:'GLC-VRF-BLOCK-PACKET-V1',network:'testnet',vault:raw(vault),round:Number(round),index:Number(index),published:hash,...packet});
   }
   return json(res,200,d);
  }
  if(u.pathname==='/api/stage2/refund-status'){
   const id=u.searchParams.get('round')||'';
   if(!/^\d{1,10}$/.test(id))return json(res,400,{error:'Invalid round'});
   let report;try{report=JSON.parse(await readFile(path.join(queueDirectory(vault),'refund-audit','round-'+id+'.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return json(res,200,{round:Number(id),status:'not-checked'});throw e;}
   const owner=Address.parse(u.searchParams.get('owner')||'').toRawString();
   return json(res,200,{round:report.round,status:report.status,expected:report.expected,due:report.due,at:report.updatedAt,transfers:Object.entries(report.transfers||{}).filter(([,t])=>t.owner===owner).map(([hash,t])=>({hash,amount:t.amount,credited:t.credited,status:t.status,transaction:t.transaction}))});
  }
  if(u.pathname==='/api/stage2/gas-recovery'){
   const id=Number(u.searchParams.get('round')),owner=Address.parse(u.searchParams.get('owner')||'');
   if(!Number.isSafeInteger(id)||id<1||id>4294967295||owner.workChain!==0)return json(res,400,{error:'Invalid round'});
   const v=await readRpc.account(vault);if(v.state!=='active'||v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Unexpected Vault');
   const snap=ledgerSnapshot(v.data),rec=snap.rounds.get(id);if(!rec)return json(res,404,{error:'Unknown round'});
   const registry=keyAddr(rec.beginParse().loadUintBig(256)),rs=await readCheckedRound(readRpc,art,registry);
   if(rs.round.id!==id)throw Error('Round mismatch');
   const pool=parsePool(rs.round.gasPool),member=dict256(rs.round.members).has(addrKey(owner));
   const plan=gasRecovery({...pool,balance:rs.balance,count:rs.round.count,member,finalized:id<=snap.summary.finalized});
   return json(res,200,{round:id,address:raw(registry),member,balance:rs.balance,due:pool.due,refund:pool.refund,...plan,owner:raw(owner),vault:raw(vault),at:rs.observedAt??Date.now()-3000});
  }
  if(u.pathname==='/api/stage2/operations'){
   const read=async filename=>{try{const d=JSON.parse(await readFile(filename,'utf8'));return d.vault===raw(vault)?d:null;}catch{return null;}};
   const [k,m]=await Promise.all([read(art.operatorPublicKey?path.join(process.env.GLC_STAGE26_CONTROL||'/var/lib/glc-stage26-keeper','status.json'):'/var/lib/glc-stage25-keeper/control/status.json'),read(path.join(queueDirectory(vault),'status.json'))]);
   // Public operational health only; never publish journal contents, secrets, or filesystem errors.
   return json(res,200,{network:'testnet',vault:raw(vault),keeper:k?{updatedAt:k.updatedAt,operatorFunded:!!art.operatorPublicKey,detail:['pool-budget','reconciliation-required'].includes(k.mode)?k.mode:undefined,mode:k.mode,balanceNano:k.balanceNano,day:k.day,dailyGrossNano:k.dailyGrossNano,dailyCapNano:k.dailyCapNano,chain:k.chain}:null,maintenance:m?{at:m.at,pendingPayouts:m.pendingPayouts,finalized:m.finalized,archiveEnabled:m.archiveEnabled,errorCount:m.errors?.length||0,refundAt:m.refundAt,refundAudit:m.refundAudit,refundError:!!m.refundError}:null});
  }
  if(u.pathname==='/api/stage2/history'){
   const before=u.searchParams.get('before');

   if(before!==null&&(
    !/^\d{1,10}$/.test(before)||
    Number(before)<1||
    Number(before)>4294967295
   ))return json(res,400,{error:'Bad cursor'});

   return json(res,200,await historyPage(before===null?null:Number(before)));
  }

  if(u.pathname==='/api/stage2/keeper'){
   if(art.operatorPublicKey)return json(res,200,{description:'Gas Pool: автоматические операции оплачены участниками',message:null});
   if(keeperBusy||concurrent>1)return json(res,429,{error:'Busy'});keeperBusy=true;
   try{const a=await nextAction(rpc,art,vault);return json(res,200,a?{description:a.description,message:tonConnectMessage(a.to,a.value,a.body,a.init)}:{description:'Пока нет операций',message:null});}finally{keeperBusy=false;}
  }
  if(u.pathname.startsWith('/api/'))return json(res,404,{error:'Not found'});
  const f=path.resolve(root,u.pathname==='/'?'index.html':decodeURIComponent(u.pathname.slice(1)));if(!f.startsWith(root+path.sep)||!(await stat(f).catch(()=>null))?.isFile())return json(res,404,{error:'Not found'});
  res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream','Cache-Control':path.extname(f)==='.html'?'no-store, max-age=0':'no-cache'});res.end(await readFile(f));
 }catch(e){console.warn('Stage2 read:',e?.message);if(!res.headersSent)json(res,503,{error:'Testnet RPC или конфигурация недоступны. Повторите позже.'});else res.end();}
});
server.listen(Number(process.env.PORT||3001),process.env.HOST||'127.0.0.1',()=>console.log('Stage2 Testnet only:',origin,raw(vault)));
