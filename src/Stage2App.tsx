import {ed25519} from '@noble/curves/ed25519.js';
import {saveCloudBackup,loadCloudBackup} from './stage27-cloud-backup.mjs';
import {admissionOpen,clockNow,serverClock,exportVrfBackup,importVrfBackup,type ClockSample} from './stage27-resilience.mjs';
import {verificationIntent,validVerificationIntent,verificationJournal,verificationConfirmed,type VerificationIntent} from './verification-sync.mjs';
import {admissionConfirmed,signatureConfirmed,signingSlot,actionBlockReason,vrfBlockReason} from './round-actions.mjs';
import {UserRejectsError} from '@tonconnect/sdk';
import {MyVrfPackets} from './Stage25Packets';
import './stage2-block-admin.css';
import {openWalletConnection} from './walletConnection';
import {Stage2History} from './Stage2History';
import {Stage2Social,Stage2Tasks,useStage2Social} from './Stage2Social';
import {Stage2Admin} from './Stage2Admin';
import {Onboarding} from './Onboarding';
import {t,localizeMessage,saveLanguage,languageFromStorage,type Language} from './i18n';
import {Shield} from 'lucide-react';
import {useEffect,useRef,useState} from 'react';
import {Address,beginCell,Cell,loadMessage} from '@ton/core';
import {Buffer} from 'buffer';
import {useTonWallet,useTonConnectUI} from '@tonconnect/ui-react';
import {Logo} from './Logo';
import {requestFullscreen,useTelegramViewport} from './telegramViewport';
import {useButtonHaptics} from './haptics';
import {Home,Trophy,Layers,MoreHorizontal,RefreshCw,ShieldCheck,Info,Share2} from 'lucide-react';

import {vrfProve,vrfPublicKey,vrfVerify} from './vrf.mjs';
import './stage1-app.css';
import './vrf-stage.css';
type Message={address:string;amount:string;payload:string;stateInit?:string};
type Profile={last?:number;has?:boolean;luck:number;streak:number;silences:number;eligible:number;banned:boolean;expiry:number;stake:string;earned:string;active:number;pending:string;withdrawDay?:number;withdrawUsed?:string};
type Check={hash:string;target:string;payload:string;expected?:{field:'stake'|'reserve';minimum:string}};
type Journal={id:string;validUntil:number;startedAt?:number;check:Check|null;verification?:VerificationIntent;receivedAt?:number;admission?:{round:number;pk:string};signature?:{round:number;target:string;group:number;manifest:string};vrf?:{round:number;target:string;payload:string;createdAt:number}};
const vaultId=import.meta.env.VITE_GLC_STAGE25_VAULT||'0:'+'0'.repeat(64);
const journalKey=(owner:string)=>'glc2:pending:'+vaultId+':'+owner;
function readJournal(owner:string):Journal|null{
 const raw=localStorage.getItem(journalKey(owner));
 if(!raw)return null;
 const j=JSON.parse(raw);
 if(j?.vrf && typeof j.vrf.createdAt==='number' &&
 Number.isFinite(j.vrf.createdAt) &&
 j.vrf.createdAt>0 &&
 Number.isSafeInteger(Math.ceil(j.vrf.createdAt)))
   j.vrf.createdAt=Math.ceil(j.vrf.createdAt);

 if(j && typeof j.receivedAt==='number' &&
 Number.isFinite(j.receivedAt) &&
 j.receivedAt>0 &&
 Number.isSafeInteger(Math.ceil(j.receivedAt)))
   j.receivedAt=Math.ceil(j.receivedAt);

 if(!j||typeof j.id!=='string'||!Number.isSafeInteger(j.validUntil)||!(j.check===null||(/^[a-f0-9]{64}$/.test(j.check.hash)&&/^[a-f0-9]{64}$/.test(j.check.payload)&&typeof j.check.target==='string')))throw Error('Некорректный журнал операции');
 if(j.startedAt!==undefined&&(!Number.isSafeInteger(j.startedAt)||j.startedAt>j.validUntil))throw Error('Некорректное время операции');
 if(j.admission&&(!Number.isSafeInteger(j.admission.round)||!/^\d{1,78}$/.test(j.admission.pk)||j.admission.pk==='0'))throw Error('Некорректный журнал заявки');
 if(j.signature&&(!Number.isSafeInteger(j.signature.round)||!Number.isSafeInteger(j.signature.group)||!/^0:[a-f0-9]{64}$/.test(j.signature.target)||!/^\d{1,78}$/.test(j.signature.manifest)))throw Error('Некорректный журнал подписи');
 if(j.vrf&&(!Number.isSafeInteger(j.vrf.round)||!Number.isSafeInteger(j.vrf.createdAt)||typeof j.vrf.target!=='string'||!/^[a-f0-9]{64}$/.test(j.vrf.payload)))throw Error('Некорректный VRF-журнал');
 if(j.verification&&!validVerificationIntent(j.verification))throw Error('Некорректный журнал верификации');
 if(j.receivedAt!==undefined&&(!j.check||!Number.isSafeInteger(j.receivedAt)||j.receivedAt<=0))throw Error('Некорректная сверка');
 return j;
}
function clearJournal(owner:string,id:string){
 if(readJournal(owner)?.id!==id)throw Error('Операция изменилась');
 localStorage.removeItem(journalKey(owner));
}
type State={attemptSnapshotAt?:number;attemptFresh?:boolean;roundSnapshotAt?:number;roundFresh?:boolean;profileSnapshotAt?:number;profileFresh?:boolean;incomplete?:boolean;network?:string;launchPending?:boolean;stale?:boolean;snapshotAt?:number;serverAt?:number;reserve?:string;vault:string;admin:string;master:string;owner:string;deployed:boolean;deploy?:Message;bind?:Message;config?:{bound:string|null;paused:boolean;verificationFee?:string;poolContribution?:string;operator?:string};ownerJetton?:string;profile?:Profile;chain?:{authorized:number;finalized:number;head:string};round?:{id:number;start:number;end:number;count:number;verifiedCount:number;phase:number;checkpoint:number;address:string;pool?:{state:number;total:string;gross:string;refund:string;due:string;balance:string;operator:string};election?:{stage:number;groups:number;next:number;timeout?:number}};fees?:{verification:string;entry:string;protocol:string;minimum:string};member?:{pk:string;seq:number;attempt:string;accepted:boolean};attempt?:{stage:number;address:string;deployed:boolean;init?:Message;seq:number;pk:string;seed:string;blockHash?:string;proof?:string;output?:string};group?:{index:number;status:number;cursor:number;deadline:number;expected:string;expectedByCursor?:string[];winner:string;signed?:string;published:string;bag:string;order:string[]}};
const op=(n:number)=>beginCell().storeUint(n,32);
const amount=(s:string)=>{if(!/^\d{1,12}(\.\d{1,9})?$/.test(s))throw Error('Введите положительную сумму GLC');const [a,b='']=s.split('.');const x=BigInt(a)*1000000000n+BigInt(b.padEnd(9,'0'));if(x<=0n)throw Error('Сумма должна быть больше нуля');return x};
const parseVerificationFee=(input:string):bigint|null=>{const text=input.trim().replace(',','.');if(!/^\d{1,3}(\.\d{1,9})?$/.test(text))return null;const [a,b='']=text.split('.');const v=BigInt(a)*1000000000n+BigInt(b.padEnd(9,'0'));return v<=100000000000n?v:null;};
const fmt=(s:string|undefined)=>{if(!s)return '0';const n=BigInt(s);return (n/1000000000n).toString()+'.'+(n%1000000000n).toString().padStart(9,'0').replace(/0+$/,'').padEnd(1,'0')};
const hex=(s:string)=>BigInt(s).toString(16).padStart(64,'0');
const timeFor=(language:Language,n:number)=>new Intl.DateTimeFormat(language==='en'?'en-GB':'ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',day:'2-digit',month:'2-digit'}).format(new Date(n*1000));
const link=(address:string)=>'https://testnet.tonviewer.com/'+Address.parse(address).toString({testOnly:true});
const pages=[{id:'home',name:'Главная',icon:Home},{id:'rewards',name:'Награды',icon:Trophy},{id:'blocks',name:'Блоки',icon:Layers},{id:'more',name:'Ещё',icon:MoreHorizontal}] as const;
type Page=typeof pages[number]['id']|'admin';
const bot=import.meta.env.VITE_GLC_BOT_USERNAME?.trim().replace(/^@/,'');
const support=import.meta.env.VITE_GLC_SUPPORT_USERNAME?.trim().replace(/^@/,'');
export function Stage2App(){
 useTelegramViewport();useButtonHaptics();
 const [page,setPage]=useState<Page>('home');
 const [visitedBlocks,setVisitedBlocks]=useState(false);
 const [visitedAdmin,setVisitedAdmin]=useState(false);
 const social=useStage2Social();
 const [language,setLanguage]=useState<Language>(languageFromStorage);
 const languageChoice=useRef<Language|null>(null);
 useEffect(()=>{document.documentElement.lang=language},[language]);
 const [tutorialOpen,setTutorialOpen]=useState(false);
 const [tutorialPage,setTutorialPage]=useState(0);

 useEffect(()=>{
  if(social.data?.language&&!languageChoice.current){
   setLanguage(social.data.language);
   saveLanguage(social.data.language);
  }
 },[social.data?.language]);

 async function changeLanguage(next:Language){
  languageChoice.current=next;
  setLanguage(next);
  saveLanguage(next);
  if(social.data)await social.update({action:'language',language:next});
 }

 const tr=(text:string)=>t(language,text);
 const time=(n:number)=>timeFor(language,n);
 const tab=page==='home'?'/':page==='blocks'?'/history':'/'+page;
 const Coins=Logo;

 function navigatePath(path:string){
  navigate(path==='/'?'home':path==='/history'?'blocks':path==='/admin'?'admin':path==='/rewards'?'rewards':'more')
 }

 const sending=useRef(false);
 const walletWait=useRef<{id:string;confirmed:()=>void}|null>(null);
 useEffect(()=>{window.Telegram?.WebApp?.ready?.();window.Telegram?.WebApp?.expand?.();requestFullscreen()},[]);
 function navigate(next:Page){if(next==='blocks')setVisitedBlocks(true);if(next==='admin')setVisitedAdmin(true);setPage(next);window.scrollTo(0,0)}
 const wallet=useTonWallet(),[ui,setWalletOptions]=useTonConnectUI();
 useEffect(()=>{setWalletOptions({language})},[language,setWalletOptions]);
 const owner=wallet?.account.chain==='-3'?Address.parse(wallet.account.address).toRawString():'';
 const [verificationFeeInput,setVerificationFeeInput]=useState('');
 const [gasTopup,setGasTopup]=useState('0.5'),[newOperator,setNewOperator]=useState(''),[rotateRound,setRotateRound]=useState('');
 const [s,setS]=useState<State|null>(null),[err,setErr]=useState(''),[busy,setBusy]=useState(false),[pending,setPending]=useState(false),[deposit,setDeposit]=useState('20'),[withdraw,setWithdraw]=useState('10'),[check,setCheck]=useState<Check|null>(null),[refreshId,setRefreshId]=useState(0),[networkErr,setNetworkErr]=useState(''),[received,setReceived]=useState(0),[seenAt,setSeenAt]=useState(0),[trace,setTrace]=useState(''),[query,setQuery]=useState('');
 const ownerRef=useRef(owner);ownerRef.current=owner;const pendingRef=useRef(pending);pendingRef.current=pending;
 const [journal,setJournal]=useState<Journal|null>(null),[journalOwner,setJournalOwner]=useState(''),[journalError,setJournalError]=useState('');
 function finish(id:string){
  try{const j=readJournal(owner);if(j&&j.id!==id)return;if(j)clearJournal(owner,id);walletWait.current?.id===id&&walletWait.current.confirmed();setJournal(null);setPending(false);setCheck(null);setReceived(0)}
  catch{setJournalError('Журнал недоступен. Не повторяйте операцию.')}
 }
 const clockSample=useRef<ClockSample|null>(null);
 const chainNow=()=>Math.floor(clockNow(clockSample.current)/1000);
 const [now,setNow]=useState(Math.floor(Date.now()/1000));
 useEffect(()=>{const t=setInterval(()=>setNow(chainNow()),1000);return()=>clearInterval(t)},[]);
 useEffect(()=>{
  setS(null);setSeenAt(0);setReceived(0);setNetworkErr('');setJournalOwner('');setJournalError('');setPending(false);setCheck(null);setJournal(null);
  if(!owner)return;
  try{
const cached=JSON.parse(
localStorage.getItem('glc2:display:'+vaultId+':'+owner)||localStorage.getItem('glc2:display:'+vaultId)||'null');
if(cached&&cached.data?.owner===owner&&
cached.data?.vault===vaultId&&
cached.data?.network==='testnet'&&
Date.now()-cached.at<900000&&cached.at<=Date.now()){
setS({...cached.data,stale:true,profileFresh:false,roundFresh:false,attemptFresh:false});
setSeenAt(0);
setNetworkErr('Показаны сохранённые данные. Обновляем Testnet…');
}
}catch{}
const restore=()=>{try{const j=readJournal(owner);setJournal(j);setPending(!!j);setCheck(j?.check||null);setReceived(j?.receivedAt||0);setJournalError('');setJournalOwner(owner)}
   catch{setJournalError('Журнал операций недоступен. Отправка заблокирована.');setJournalOwner('')}};
  restore();
  const sync=(e:StorageEvent)=>{if(e.key===null||e.key===journalKey(owner))restore()};
  window.addEventListener('storage',sync);return()=>window.removeEventListener('storage',sync);
 },[owner]);
 useEffect(()=>{if(!owner)return;let stopped=false;let timer:ReturnType<typeof setTimeout>;let abort:AbortController|undefined;
  const refresh=async()=>{abort=new AbortController();const request=abort;const sentAt=performance.now();const timeout=setTimeout(()=>request.abort(),40000);let delay=pendingRef.current?1200:2500;if(document.visibilityState==='hidden'&&!pendingRef.current)delay=12000;try{const r=await fetch('/api/stage2/state?owner='+encodeURIComponent(owner)+(pendingRef.current?'&urgent=1':''),{cache:'no-store',signal:request.signal});const d=await r.json();if(!r.ok)throw Error(d.error);if(d.owner!==owner||d.vault!==vaultId||d.network!=='testnet')throw Error('Wrong state');if(!stopped){if(Number.isSafeInteger(d.serverAt)){const sample=serverClock(d.serverAt,performance.now(),performance.now()-sentAt);if(sample)clockSample.current=sample;setNow(chainNow())}setS(prev=>{
 if(prev&&prev.owner===owner&&(prev.profileSnapshotAt??prev.snapshotAt??0)>(d.profileSnapshotAt??d.snapshotAt??0))return prev;
 if(d.incomplete&&!d.round&&prev?.owner===owner&&prev.vault===vaultId&&prev.round&&prev.round.id===d.chain?.authorized&&d.chain.finalized<prev.round.id)
  return {...d,round:prev.round,fees:prev.fees,member:prev.member,attempt:prev.attempt,group:prev.group,roundSnapshotAt:prev.roundSnapshotAt,attemptSnapshotAt:prev.attemptSnapshotAt,roundFresh:false,attemptFresh:false};
 return d;
});setSeenAt(prev=>Math.max(prev,Number.isSafeInteger(d.snapshotAt)?d.snapshotAt:0));if(d.stale)delay=2000;setNetworkErr(d.stale?(d.profileFresh?'Обновляем отдельные данные раунда…':'Свежие данные ещё не получены. Показаны последние подтверждённые данные.'):'')}}catch(e){if(!stopped)setNetworkErr('Связь с Testnet временно недоступна. Повторяем автоматически.')}finally{clearTimeout(timeout);if(!stopped)timer=setTimeout(refresh,delay)}};void refresh();return()=>{stopped=true;abort?.abort();clearTimeout(timer)};
 },[owner,refreshId]);
 useEffect(()=>{const wake=()=>{if(document.visibilityState==='visible')setRefreshId(x=>x+1)};window.addEventListener('focus',wake);document.addEventListener('visibilitychange',wake);return()=>{window.removeEventListener('focus',wake);document.removeEventListener('visibilitychange',wake)}},[]);
 useEffect(()=>{
  if(!check||!owner||journalOwner!==owner||!journal||!pending||received)return;let stopped=false;let timer:ReturnType<typeof setTimeout>;
  const poll=async()=>{try{const current=readJournal(owner);if(!current||current.id!==journal.id)return; if(current.verification&&chainNow()<current.verification.startedAt+8)return;if((current.admission||current.signature||current.vrf)&&current.startedAt!==undefined&&chainNow()<current.startedAt+8&&current.validUntil-chainNow()>12)return;const params=new URLSearchParams({owner,hash:check.hash,target:check.target,payload:check.payload});const res=await fetch('/api/stage2/receipt?'+params,{cache:'no-store',signal:AbortSignal.timeout(25000)});if(!res.ok)throw Error('RPC');const d=await res.json();if(stopped||readJournal(owner)?.id!==journal.id)return;
   if(d.status==='failed'){finish(journal.id);setErr(journal.admission?'Заявка отклонена сетью. Если другой участник уже запустил раунд, обновите статус и проверьте возврат в кошельке перед повторной заявкой.':'Транзакция отклонена в сети. Проверьте историю кошелька.');setRefreshId(x=>x+1);return}
   if(d.status==='confirmed'){const t=Number.isSafeInteger(d.confirmedAt)?(d.confirmedAt+1)*1000:Math.ceil(clockNow(clockSample.current));const j=readJournal(owner);if(!j||j.id!==journal.id)return;const next={...j,receivedAt:t};localStorage.setItem(journalKey(owner),JSON.stringify(next));setJournal(next);setReceived(t);setRefreshId(x=>x+1);return}
  }catch{}finally{if(!stopped)timer=setTimeout(poll,7000)}};void poll();return()=>{stopped=true;clearTimeout(timer)};
 },[check,owner,pending,received,journal,journalOwner]);
 useEffect(()=>{
  if(!received||!check||!s||s.vault!==vaultId||s.owner!==owner||journalOwner!==owner||!journal)return;
  const completedRound=journal.signature&&s.profileFresh&&s.chain&&s.chain.finalized>=journal.signature.round;
  if(!completedRound&&(s.stale||seenAt<received))return;
  const e=check.expected;
  if(e&&BigInt(e.field==='reserve'?s.reserve||'0':s.profile?.stake||'0')<BigInt(e.minimum))return;
  finish(journal.id);
 },[received,check,s,seenAt,journal,journalOwner,owner]);
 useEffect(()=>{if(pending&&journalOwner===owner&&journal&&admissionConfirmed(journal.admission,s,owner,vaultId)){finish(journal.id);setErr('');}},[busy,pending,journalOwner,owner,journal,s]);
 useEffect(()=>{
  if(pending&&journalOwner===owner&&journal&&verificationConfirmed(journal,s,owner,vaultId,now,seenAt)){finish(journal.id);setErr('');}
 },[pending,journalOwner,owner,journal,s,now,seenAt]);
 const [versionChanged,setVersionChanged]=useState(false);
 useEffect(()=>{let stopped=false;const checkVersion=async()=>{try{const r=await fetch('/api/stage2/version',{cache:'no-store',signal:AbortSignal.timeout(5000)});const d=await r.json();if(!stopped&&r.ok&&d.vault===vaultId&&d.release!=='stage28-pof-1')setVersionChanged(true)}catch{}};void checkVersion();const timer=setInterval(checkVersion,60000);return()=>{stopped=true;clearInterval(timer)}},[]);
 const proofRef=useRef(''),socialRef=useRef(social);socialRef.current=social;
 useEffect(()=>ui.onStatusChange(connected=>{
  if(!connected||!proofRef.current)return;
  const proof=connected.connectItems?.tonProof;
  if(connected.account.chain!=='-3'||!proof||!('proof' in proof)||proof.proof.payload!==proofRef.current){setErr('Не получено подтверждение Testnet-кошелька');return}
  proofRef.current='';
  const address=Address.parse(connected.account.address).toRawString();
  void socialRef.current.update({action:'wallet_bind',wallet:address,chain:connected.account.chain,proof:proof.proof,walletStateInit:connected.account.walletStateInit}).then(result=>{if(result?.wallet!==address)setErr('Не удалось подтвердить кошелёк. Повторите подтверждение.');else setErr('');}).catch(()=>setErr('Не удалось подтвердить кошелёк.'));
 }),[ui]);
 async function proveWallet(){
  setErr('');
  if(!social.data){setErr('Откройте приложение через Telegram.');return;}
  try{
   await openWalletConnection(ui,async()=>{
    const challenge=await social.update({action:'wallet_challenge'});
    if(!challenge?.walletChallenge)throw Error('Не удалось получить запрос подписи');
    proofRef.current=challenge.walletChallenge;
    return {payload:challenge.walletChallenge};
   });
  }catch(e){proofRef.current='';setErr(String(e))}
 }
 const isAdmin=!!owner&&s?.admin===owner;
 const isViewer=social.data?.adminRole==='viewer';
 const canViewAdmin=isAdmin||isViewer;
 useEffect(()=>{
  if(page==='admin'&&!canViewAdmin)setPage('home')
 },[page,canViewAdmin]);
 const p=s?.profile,r=s?.round,f=s?.fees,m=s?.member,a=s?.attempt,g=signingSlot(s?.group,r?.election?.timeout,now);
 useEffect(()=>{
  if(!owner||!pending||journalOwner!==owner||!journal?.signature)return;
  if(signatureConfirmed(journal.signature,s,owner,vaultId,BigInt('0x'+Address.parse(owner).hash.toString('hex')).toString())){finish(journal.id);setErr('');}
 },[owner,pending,journalOwner,journal,s]);
 const currentVerificationFee=s?.config?.verificationFee;
 const poolContribution=BigInt(s?.config?.poolContribution||"0");
 const nextVerificationFee=parseVerificationFee(verificationFeeInput);
 useEffect(()=>{
  const intent=journal?.vrf;
  if(!intent||!pending||journalOwner!==owner||!s||!s.roundFresh||!s.attemptFresh||!s.attemptSnapshotAt||now*1000-s.attemptSnapshotAt>=30000||s.owner!==owner||s.vault!==vaultId||r?.id!==intent.round||!a||a.stage<3||a.address!==intent.target)return;
  if(!a.proof||!a.output||!(/^[a-f0-9]{160}$/.test(a.proof))||!(/^[a-f0-9]{128}$/.test(a.output)))return;
  const actual=op(6).storeRef(beginCell().storeBuffer(Buffer.from(a.proof,'hex')).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(a.output,'hex')).endCell()).endCell().hash().toString('hex');
  if(actual===intent.payload){finish(journal.id);setErr('');}
 },[journal,pending,busy,journalOwner,owner,s,seenAt,r,a]);
 const slot=Math.floor(now/1200),slotStart=slot*1200;
 const canLaunch=!!p&&!!s?.chain&&!!s.config?.bound&&!s.config.paused&&!s.launchPending&&!r&&s.chain.authorized===s.chain.finalized&&slot>s.chain.finalized&&admissionOpen(now,slotStart,slotStart+300)&&!p.banned&&p.expiry>now&&p.active===0&&p.pending==='0'&&p.eligible<=slot&&(!p.has||(p.last??0)<slot)&&BigInt(p.stake)>=10010000000n&&BigInt(s.reserve||'0')>=10000000000n;
 const canJoin=!!r&&!!f&&!!p&&!s?.config?.paused&&admissionOpen(now,r.start,r.end-600)&&r.phase===0&&!p.banned&&p.expiry>now&&p.active===0&&p.pending==='0'&&p.eligible<=r.id&&(!p.has||(p.last??0)<r.id);
 
useEffect(()=>{
if(!s||!owner||seenAt<=0||s.owner!==owner||
s.vault!==vaultId||networkErr)return;
try{
const data=s as State & {network?:string};
if(data.network!=='testnet')return;
const entry=JSON.stringify({at:seenAt,data});
if(entry.length<200000)
localStorage.setItem('glc2:display:'+vaultId+':'+owner,entry);
}catch{}
},[s,owner,seenAt,networkErr]);

const sendBlock=actionBlockReason({owner,busy,pending,journalError,journalOwner,s,vault:vaultId,seenAt,now,networkErr});
 const canSend=!sendBlock;
 const roundBlock=actionBlockReason({owner,busy,pending,journalError,journalOwner,s,vault:vaultId,seenAt,now,networkErr,scope:'round'});
 const canSendRound=!roundBlock;
 const reasons:Record<string,[string,string]>={wallet:['Подключите Testnet-кошелёк.','Connect a Testnet wallet.'],busy:['Операция выполняется в кошельке.','Wallet operation in progress.'],journal:['Журнал операций недоступен.','Operation journal unavailable.'],pending:['Проверяем предыдущую транзакцию. Повторно платить не нужно.','Checking the previous transaction. Do not pay again.'],state:['Ожидаем состояние вашего кошелька и контракта.','Waiting for your wallet and contract state.'],freshness:['Обновляем данные блокчейна.','Refreshing blockchain state.'],deadline:['Время подтверждения истекло.','Confirmation window expired.'],stage:['Ожидаем готовности контракта.','Waiting for contract readiness.'],key:['Локальный VRF-ключ отсутствует или не совпадает. Откройте приложение на устройстве, где подавали заявку.','VRF key missing or mismatched. Use the device where you entered.']};
 const reasonText=(code:string)=>reasons[code]?.[language==='en'?1:0]||'';
 const refreshButton=<button type="button" className="secondary" onClick={()=>setRefreshId(x=>x+1)}><RefreshCw size={16}/>{language==='en'?'Refresh status':'Обновить статус'}</button>;
 const blockedNotice=(code:string)=>code&&<><small role="status">{reasonText(code)}</small>{['pending','freshness','state'].includes(code)&&refreshButton}</>;
 let keyStatus='';
 if(a?.stage===2&&m&&!m.accepted){try{if(Buffer.from(vrfPublicKey(key(false))).toString('hex')!==hex(m.pk))keyStatus='key';}catch{keyStatus='key';}}
 const vrfActionBlock=actionBlockReason({owner,busy,pending,journalError,journalOwner,s,vault:vaultId,seenAt,now,networkErr,scope:'vrf'});
 const vrfBlocked=vrfBlockReason({base:vrfActionBlock,r,m,a,now,keyStatus});
 const phaseText=s?.incomplete&&!r?(language==='en'?'Fetching round state':'Обновляем состояние текущего раунда'):!r?(language==='en'?"Waiting for a new round":"Ожидаем активации нового раунда"):r.phase===0?(now<r.start?(language==='en'?"Waiting for start":"Ожидание начала"):now<r.end-600?(language==='en'?"Registration open":"Приём заявок"):now<r.end?(language==='en'?"VRF verification":"Проверка VRF"):(language==='en'?"Waiting for closure":"Ожидание закрытия")):r.phase===1?(language==='en'?"Waiting for checkpoint #":"Ожидание контрольного блока #")+r.checkpoint:r.phase===3?(language==='en'?"Round cancelled, settling":"Раунд отменён, расчёт"):r.election?.stage===4?(language==='en'?"Final settlement":"Финальный расчёт"):r.election?.stage===3?(language==='en'?"Signatures and publication":"Подписи и публикация"):r.election?.stage===2?(language==='en'?"Forming blocks":"Формирование блоков"):(language==='en'?"Allocating participants":"Распределение участников");
 function key(create:boolean,roundId=r?.id){
  if(!s||!roundId||!owner)throw Error('Раунд не выбран');
  const id='glc-stage2-vrf:'+s.vault+':'+owner+':'+roundId;const old=localStorage.getItem(id);
  if(old){if(!/^[a-f0-9]{64}$/.test(old))throw Error('Повреждён локальный ключ');return Buffer.from(old,'hex')}
  if(!create)throw Error('Ключ на другом устройстве. Не заменяйте его после регистрации.');
  const k=Buffer.from(crypto.getRandomValues(new Uint8Array(32)));localStorage.setItem(id,k.toString('hex'));return k;
 }
 const [auditRound,setAuditRound]=useState(''),[refundReport,setRefundReport]=useState<any>(null),[recoveryPlan,setRecoveryPlan]=useState<any>(null),[auditErr,setAuditErr]=useState('');
 const auditId=auditRound||String(r?.id||p?.last||s?.chain?.finalized||'');
 useEffect(()=>{setAuditRound('');setRefundReport(null);setRecoveryPlan(null);setAuditErr('')},[owner]);
 useEffect(()=>{setRefundReport(null);setRecoveryPlan(null);if(!owner||!/^\d{1,10}$/.test(auditId))return;
  let stopped=false;const c=new AbortController();
  const run=async()=>{try{const q='?round='+auditId+'&owner='+encodeURIComponent(owner);const res=await fetch('/api/stage2/refund-status'+q,{cache:'no-store',signal:c.signal});if(!res.ok)throw Error('Refund status unavailable');const d=await res.json();if(!stopped){setRefundReport(d);setAuditErr('')}}catch{if(!stopped)setAuditErr('Сверка временно недоступна')}};
  void run();const timer=setInterval(run,15000);return()=>{stopped=true;c.abort();clearInterval(timer)};
 },[owner,auditId]);
 async function getRecovery(){const res=await fetch('/api/stage2/gas-recovery?round='+auditId+'&owner='+encodeURIComponent(owner),{cache:'no-store',signal:AbortSignal.timeout(25000)});if(!res.ok)throw Error('Не удалось проверить Gas Pool');const d=await res.json();if(d.vault!==vaultId||d.owner!==owner||d.round!==Number(auditId)||ownerRef.current!==owner)throw Error('Неверный раунд');return d;}
 async function checkRecovery(){try{setRecoveryPlan(await getRecovery());setAuditErr('')}catch(e){setAuditErr(String(e))}}
 const [backupPassword,setBackupPassword]=useState(''),[backupText,setBackupText]=useState(''),[backupNotice,setBackupNotice]=useState(''),[backupBusy,setBackupBusy]=useState(false);
 useEffect(()=>{setBackupPassword('');setBackupText('');setBackupNotice('')},[owner,r?.id,slot]);
 const cloudSession=useRef<{owner:string,password:string}|null>(null);
 const [cloudEnabled,setCloudEnabled]=useState(false);
 const cloudApi=()=> (window.Telegram?.WebApp as any)?.CloudStorage;
 useEffect(()=>{cloudSession.current=null;setCloudEnabled(false)},[owner]);
 async function transferVrf(restore:boolean,cloud=false){
  if(!owner||!s||s.owner!==owner||s.vault!==vaultId||!clockSample.current)return;
  const id=r?.id??slot,scope={vault:vaultId,owner,round:id},storageKey='glc-stage2-vrf:'+vaultId+':'+owner+':'+id;
  const committed=m?.pk&&m.pk!=='0'?hex(m.pk):journal?.admission?.round===id?hex(journal.admission.pk):null;
  setBackupBusy(true);setBackupNotice('');
  try{
   if(restore){
    if(!committed)throw Error('Восстановление доступно после получения подтверждённого публичного ключа заявки.');
    const result=cloud?await loadCloudBackup(cloudApi(),{...scope,publicKey:committed},backupPassword):await importVrfBackup(scope,backupText,backupPassword);
    if(ownerRef.current!==owner)throw Error('Кошелёк изменился');
    if(Buffer.from(vrfPublicKey(Buffer.from(result,'hex'))).toString('hex')!==committed)throw Error('Ключ не совпадает с заявкой');
    const old=localStorage.getItem(storageKey);
    if(old&&old!==result)throw Error('На этом устройстве уже есть другой ключ. Автоматическая замена запрещена.');
    localStorage.setItem(storageKey,result);setRefreshId(x=>x+1);setBackupNotice('VRF-ключ восстановлен.');setBackupText('');
   }else{
    const secret=Buffer.from(key(!committed,id));if(committed&&Buffer.from(vrfPublicKey(secret)).toString('hex')!==committed)throw Error('Локальный ключ не совпадает с заявкой');
    const result=cloud?await saveCloudBackup(cloudApi(),{...scope,publicKey:Buffer.from(vrfPublicKey(secret)).toString('hex')},secret.toString('hex'),backupPassword):await exportVrfBackup(scope,secret.toString('hex'),backupPassword);
    if(ownerRef.current!==owner)throw Error('Кошелёк изменился');
    setBackupText(result);setBackupNotice(cloud?'Зашифрованная копия сохранена в Telegram и проверена. Сохраните пароль отдельно.':'Сохраните зашифрованный текст отдельно. Без пароля восстановление невозможно.');
   }
  }catch(e){setBackupNotice(String(e))}finally{setBackupPassword('');setBackupBusy(false)}
 }
 async function send(message:Message|(()=>Message|Promise<Message>),expected?:Check['expected'],vrfRound?:number,deadline?:number,roundAction=false){
  if((roundAction?(vrfRound!==undefined?!!vrfActionBlock:!canSendRound):!canSend)||sending.current){setErr(reasonText(roundAction?(vrfRound!==undefined?vrfActionBlock:roundBlock):sendBlock)||'Операция выполняется');return;}
  sending.current=true;setBusy(true);setErr('');
  const execute=async()=>{
   if(ownerRef.current!==owner||readJournal(owner))throw Error('Уже есть незавершённая операция');
   if(roundAction&&(!s?.roundSnapshotAt||chainNow()*1000-s.roundSnapshotAt>=30000||vrfRound!==undefined&&(!s.attemptSnapshotAt||chainNow()*1000-s.attemptSnapshotAt>=30000)))throw Error('Данные раунда устарели. Обновите статус.');
   const msg=typeof message==='function'?await message():message;
   if(ownerRef.current!==owner||readJournal(owner))throw Error('Кошелёк или операция изменились');
   const validUntil=Math.min(chainNow()+120,deadline??Infinity);
   if(validUntil<=chainNow())throw Error(language==="en"?"Signing deadline passed":"Срок подписи истёк");
   const j:Journal={id:crypto.randomUUID(),validUntil,startedAt:chainNow(),check:null};
   const payloadCell=Cell.fromBase64(msg.payload);const body=payloadCell.beginParse();
   const vi=verificationIntent({address:msg.address,body:payloadCell},vaultId,s?.profile,chainNow());if(vi)j.verification=vi;
   if(Address.parse(msg.address).toRawString()===vaultId&&body.remainingBits>=32+32+256){
    const opcode=body.loadUint(32);
    if(opcode===6||opcode===24){
     if(deadline===undefined||!admissionOpen(chainNow(),0,deadline))throw Error('До закрытия приёма заявок менее 20 секунд. Дождитесь следующего слота.');
     j.admission={round:body.loadUint(32),pk:body.loadUintBig(256).toString()};
    }
   }
   if(r&&Address.parse(msg.address).toRawString()===r.address&&body.remainingBits===32+16+256&&body.remainingRefs===1&&body.loadUint(32)===11)j.signature={round:r.id,target:r.address,group:body.loadUint(16),manifest:body.loadUintBig(256).toString()};
   if(vrfRound!==undefined)j.vrf={round:vrfRound,target:Address.parse(msg.address).toRawString(),payload:Cell.fromBase64(msg.payload).hash().toString('hex'),createdAt:Math.ceil(clockNow(clockSample.current))};
   if(j.admission&&cloudSession.current?.owner===owner){
    const secret=key(false,j.admission.round);
    const publicKey=Buffer.from(vrfPublicKey(secret)).toString('hex');
    if(publicKey!==hex(j.admission.pk))throw Error('VRF key mismatch');
    await saveCloudBackup(cloudApi(),{vault:vaultId,owner,round:j.admission.round,publicKey},secret.toString('hex'),cloudSession.current.password);
    if(ownerRef.current!==owner||readJournal(owner)||deadline===undefined||!admissionOpen(chainNow(),0,deadline))throw Error('Состояние изменилось во время резервного копирования. Оплата не отправлена.');
    j.validUntil=Math.min(chainNow()+120,deadline);j.startedAt=chainNow();
   }
   localStorage.setItem(journalKey(owner),JSON.stringify(j));
   setJournal(j);setPending(true);setCheck(null);setReceived(0);setRefreshId(x=>x+1);
   let result;
   let timeout:ReturnType<typeof setTimeout>|undefined;
   try{
    const confirmed=new Promise<null>(resolve=>{walletWait.current={id:j.id,confirmed:()=>resolve(null)}});
    const expired=new Promise<never>((_,reject)=>{timeout=setTimeout(()=>reject(Error('Кошелёк не вернул результат. Проверяем блокчейн, не повторяйте оплату.')),Math.max(1000,(j.validUntil-chainNow()+15)*1000))});
    result=await Promise.race([ui.sendTransaction({network:'-3',from:owner,validUntil:j.validUntil,messages:[msg]}),confirmed,expired]);
   }
   catch(e){
    if(e instanceof UserRejectsError&&readJournal(owner)?.id===j.id){
     if(ownerRef.current===owner)finish(j.id);else clearJournal(owner,j.id);
     throw Error(language==='en'?'Cancelled in wallet; no message submitted.':'Отменено в кошельке. Сообщение не отправлено.');
    }
    throw e;
   }finally{clearTimeout(timeout);if(walletWait.current?.id===j.id)walletWait.current=null;}
   if(!result)return; // Canonical contract evidence already completed this exact intent.
   const external=loadMessage(Cell.fromBase64(result.boc).beginParse());
   const next={...j,check:{hash:external.body.hash().toString('hex'),target:msg.address,payload:Cell.fromBase64(msg.payload).hash().toString('hex'),expected}};
   if(!readJournal(owner))return;
   if(readJournal(owner)?.id!==j.id)throw Error('Журнал операции изменился');
   localStorage.setItem(journalKey(owner),JSON.stringify(next));
   if(ownerRef.current===owner){setJournal(next);setCheck(next.check);setRefreshId(x=>x+1)}
  };
  try{
   if(navigator.locks)await navigator.locks.request(journalKey(owner),{ifAvailable:true},async lock=>{if(!lock)throw Error('Операция выполняется в другом окне');await execute()});
   else await execute();
  }catch(e){
   if(ownerRef.current===owner){setErr(String(e));try{const j=readJournal(owner);setJournal(j);setPending(!!j);setCheck(j?.check||null)}catch{setJournalError('Не удалось прочитать журнал. Не повторяйте операцию.')}}
  }finally{sending.current=false;setBusy(false)}
 }
 function msg(to:string,body:ReturnType<typeof beginCell>,value:bigint):Message{return{address:Address.parse(to).toString({testOnly:true,bounceable:true}),amount:value.toString(),payload:body.endCell().toBoc().toString('base64')}}
 function takeDeposit(reserve:boolean){
  if(!s?.ownerJetton)throw Error('Jetton Wallet недоступен');
  const q=crypto.getRandomValues(new Uint32Array(2));const serial=(BigInt(q[0])<<32n)|BigInt(q[1]);
  return msg(s.ownerJetton,op(0x0f8a7ea5).storeUint(serial,64).storeCoins(amount(deposit)).storeAddress(Address.parse(s.vault)).storeAddress(Address.parse(owner)).storeBit(0).storeCoins(50000000n).storeBit(0).storeUint(reserve?0x474c4352:0,32),250000000n);
 }
 function vrfStep(){
  if(!a||!r||!m)throw Error('Нет заявки');
  if(!a.deployed){if(!a.init)throw Error('Нет инициализации');return a.init}
  let b;
  if(a.stage===0)b=op(1).storeUint(BigInt(m.pk),256);
  else if(a.stage===1)b=op(2);
  else if(a.stage===2){
   const secret=key(false),pub=Buffer.from(vrfPublicKey(secret));
   if(pub.toString('hex')!==hex(m.pk)||!a.blockHash)throw Error('Ключ или блок не совпадает');
   const seed=beginCell().storeUint(0x474c4331,32).storeAddress(Address.parse(owner)).storeUint(r.id,32).storeUint(a.seq,32).storeBuffer(Buffer.from(a.blockHash,'hex')).storeBuffer(pub).endCell().hash();
   if(seed.toString('hex')!==hex(a.seed))throw Error('Некорректный seed');
   const packet=vrfProve(secret,seed);if(!vrfVerify(pub,seed,packet.proof,packet.output))throw Error('Ошибка VRF');
   b=op(6).storeRef(beginCell().storeBuffer(Buffer.from(packet.proof)).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(packet.output)).endCell());
  }else throw Error('Ожидается автоматическая проверка');
  return msg(a.address,b,500000000n);
 }
 const remaining=g?.deadline?Math.max(0,g.deadline-now):0;
 const withdrawRemaining=5000000000000n-(p?.withdrawDay===Math.floor(now/86400)?BigInt(p.withdrawUsed||'0'):0n);
 const groupCard=g&&r&&<section className="card stack"><h2>{language==="en"?"Block ":"Блок "}{g.index+1}</h2><p>{g.status===3?(g.expiredAwaitingSettlement?(language==='en'?"All signing windows expired — settlement pending":"Все окна подписи истекли — ожидаем расчёт"):(language==='en'?"All silent — no reward":"Все молчат — без награды")):g.status===2?(language==='en'?"Signature accepted":"Подпись принята"):g.status===1?(language==='en'?"Waiting for signature":"Ожидается подпись"):(language==='en'?"Waiting for start":"Ожидание начала")}</p>{g.status===1&&<p>{language==="en"?"Candidate ":"Кандидат "}{g.cursor+1}/{g.order.length} · {time(g.deadline)}</p>}{g.status===1&&<p role="status">{remaining>0?(language==="en"?"Time left: ":"До истечения срока: ")+Math.floor(remaining/60)+":"+String(remaining%60).padStart(2,"0"):(language==="en"?"Deadline passed; refreshing signing status":"Срок истёк; обновляем статус подписи")}{r.election?.timeout!==undefined&&<small> · {language==="en"?"Slot: ":"Окно: "}{r.election.timeout} {language==="en"?"sec":"сек"}</small>}</p>}{g.status===1&&g.order[g.cursor]===owner&&!g.awaitingSlot&&<><button disabled={!canSendRound||now>=g.deadline} onClick={()=>void send(()=>{const secret=key(false);if(!m||Buffer.from(vrfPublicKey(secret)).toString('hex')!==hex(m.pk))throw Error('Восстановите VRF-ключ для подписи блока');const sig=ed25519.sign(Buffer.from(hex(g.expected),'hex'),secret);return msg(r.address,op(11).storeUint(g.index,16).storeUint(BigInt(g.expected),256).storeRef(beginCell().storeBuffer(Buffer.from(sig)).endCell()),100000000n)},undefined,undefined,g.deadline,true)}>{language==="en"?"Sign your block":"Подписать свой блок"}</button>{blockedNotice(now>=g.deadline?'deadline':roundBlock)}</>}{g.published!=='0'&&<p style={{overflowWrap:'anywhere'}}>{language==="en"?"Block hash: ":"Хэш блока: "}{hex(g.published)}</p>}{g.bag!=='0'&&<p style={{overflowWrap:'anywhere'}}>TON Storage BagID: {hex(g.bag)}</p>}</section>;
 return <div className="stage1-shell">      {(tab === '/' || tab === '/rewards') && (
        <header className={`header ${tab === '/rewards' ? 'rewards-header card' : ''}`}>
          <div className="brand">
            <Coins size={34} />
            <div className="brand-copy">
              <h1>GoodLuckCoin</h1>
              <small>
                {tab === '/'
                  ? 'Proof of Fortune'
                  : language === 'ru'
                    ? 'Испытайте свою удачу в ежедневных розыгрышах'
                    : 'Test your luck in daily draws'}
              </small>
            </div>
          </div>
          {tab === '/' && (
            <div
              className="header-language"
              role="group"
              aria-label={language === 'ru' ? 'Язык интерфейса' : 'Interface language'}
            >
              <button
                type="button"
                className={language === 'ru' ? 'active' : ''}
                aria-label="Русский"
                aria-pressed={language === 'ru'}
                disabled={busy||social.busy}
                onClick={() => void changeLanguage('ru')}
              >
                RU
              </button>
              <button
                type="button"
                className={language === 'en' ? 'active' : ''}
                aria-label="English"
                aria-pressed={language === 'en'}
                disabled={busy||social.busy}
                onClick={() => void changeLanguage('en')}
              >
                EN
              </button>
            </div>
          )}
        </header>
      )}
<main className="container"><div className="stage1-banner"><ShieldCheck size={18}/><div><strong>{language==="en"?"TON Testnet · Stage 2.8 · PoF blocks":"TON Testnet · Stage 2.8 · проверяемые PoF-блоки"}</strong><small>{language==="en"?"Do not use real funds or your main wallet.":"Не используйте реальные деньги или основной кошелёк."}</small><p><a href="/stage27-preview">{tr("Stage 2.7: залоги и награды ↗")}</a> · <a href="/stage25-bonus">{tr("Предыдущий Vault: залоги и награды ↗")}</a> · <a href="/stage25-previous">{tr("Ранний Stage 2.5 ↗")}</a> · <a href="/stage2-legacy">{tr("Stage 2: старый контракт ↗")}</a></p></div></div>
 <div hidden={page!=='home'} className="home-grid"><section className="card stack"><h2>{language==="en"?"Wallet":"Кошелёк"}</h2><div className="glc-wallet-actions">
 {wallet?<>
  <div className="glc-wallet-address" title={wallet.account.address}>
   {Address.parse(wallet.account.address).toString({testOnly:wallet.account.chain==='-3'}).slice(0,8)}
   …
   {Address.parse(wallet.account.address).toString({testOnly:wallet.account.chain==='-3'}).slice(-6)}
  </div>

  <button className="secondary" disabled={busy||pending}
   onClick={()=>void ui.disconnect().catch(e=>setErr(String(e)))}>
   {tr('Отключить')}
  </button>
 </>:<button disabled={busy}
  onClick={()=>{if(social.data)void proveWallet();else void ui.openModal().catch(e=>setErr(String(e)))}}>
  {tr('Подключить кошелек')}
 </button>}
 </div>{/* GLC wallet proof unified */}{owner&&social.data&&<><p className="muted">{social.data.wallet===owner?(language==='en'?"Wallet ownership verified":"Владение адресом подтверждено"):(language==='en'?"Wallet is not verified for the Telegram profile":"Кошелёк не подтверждён для профиля Telegram")}</p>{social.data.wallet!==owner&&<button className="secondary" disabled={busy||pending||social.busy} onClick={()=>void proveWallet()}>{language==="en"?"Verify wallet ownership":"Подтвердить владение кошельком"}</button>}</>}{owner&&!social.data&&<p className="muted">{language==='en'?'Open the Mini App in Telegram to verify wallet ownership.':'Откройте Mini App через Telegram, чтобы подтвердить владение кошельком.'}</p>}{wallet&&!owner&&<p className="vrf-alert">{language==="en"?"Select the test network.":"Выберите тестовую сеть."}</p>}{s&&<a href={link(s.vault)} target="_blank" rel="noreferrer">{language==="en"?"Reserve / vault contract ↗":"Резерв / контракт учёта ↗"}</a>}</section>
 {s&&!s.deployed&&<section className="card stack"><h2>{language==="en"?"Waiting for launch":"Ожидание запуска"}</h2>{s.deploy?<button disabled={!canSend} onClick={()=>void send(s.deploy!)}>{language==="en"?"Deploy test contract":"Развернуть тестовый контракт"}</button>:<p>{language==="en"?"The administrator has not deployed the contract.":"Администратор ещё не развернул контракт."}</p>}</section>}
 {s?.bind&&<section className="card stack"><h2>{language==="en"?"Bind test Jetton wallet":"Привязка тестового Jetton Wallet"}</h2><p>{language==="en"?"Check the test Jetton Master address before confirming.":"Перед подтверждением проверьте адрес тестового Jetton Master."}</p><code className="mono wrap">{s.master}</code><button disabled={!canSend} onClick={()=>void send(s.bind!)}>{language==="en"?"Bind once":"Привязать один раз"}</button></section>}
 {s?.config?.bound&&p&&<><section className="card balance">
    <div className="balance-main">
        <div>
            <h2 className="balance-label">{language==="en"?"Accumulated rewards":"Накопленные награды"}</h2>
            <p className="balance-amount">{fmt(p.earned)} <span>GLC</span></p>
        </div>
        <span className="coin-disc"><Logo size={25}/></span>
    </div>
    <div className="luck-panel">
        <div className="row">
            <div>
                <small className="luck-label">{language==="en"?"Luck Level":"Уровень удачи"}</small>
                <strong className="luck-value">{(p.luck/1000).toFixed(3)} <small>{language==="en"?"/ 3 points":"/ 3 пункта"}</small></strong>
            </div>
            <div className="chance">
                <small>Luck Level</small>
                <strong>{language==="en"?"Win streak: ":"Серия побед: "}{p.streak}</strong>
            </div>
        </div>
        <progress aria-label="Luck Level" max={3000} value={p.luck}/>
    </div>
    <div className="row">
        <div><small>{language==="en"?"Stake":"Залог"}</small><p><strong>{fmt(p.stake)} GLC</strong></p></div>
        <button className="secondary" onClick={()=>navigate('rewards')}>{language==="en"?"Go to rewards":"К наградам"}</button>
    </div><p>{p.banned?(language==='en'?'Reverification required':'Требуется повторная верификация'):p.expiry>now?(language==='en'?"Verified until ":"Верифицирован до ")+time(p.expiry):(language==='en'?"Verification required":"Верификация требуется")} · {language==='en'?'Violations:':'Нарушений:'} {p.silences}</p>
    <div className="stack" data-testid="profile-verification">
      <small>{language==='en'?'Verification fee: ':'Комиссия верификации: '}{currentVerificationFee!==undefined?fmt(currentVerificationFee)+' TON':f?fmt(f.verification)+' TON':'—'}</small>
      {p.expiry<=now&&<small>{language==='en'?'First verification or renewal: +20 GLC to stake.':'Первая верификация или продление: +20 GLC в залог.'}</small>}
      <button disabled={!canSend||currentVerificationFee===undefined||!s.config?.bound||!!s.config?.paused||p.active!==0||p.pending!=='0'||(p.expiry>now&&!p.banned)||(p.expiry<=now&&BigInt(s.reserve||'0')<20000000000n)} onClick={()=>void send(()=>{if(currentVerificationFee===undefined)throw Error(language==='en'?'Fee unavailable':'Комиссия недоступна');return msg(s.vault,op(5).storeUint(0,32).storeUint(BigInt(currentVerificationFee),64),BigInt(currentVerificationFee)+50000000n)})}>{p.expiry>now&&!p.banned?(language==='en'?'Already verified':'Верификация пройдена'):p.banned?(language==='en'?'Reverify':'Пройти повторную верификацию'):p.expiry>0?(language==='en'?'Renew verification':'Продлить верификацию'):(language==='en'?'Verify now':'Пройти верификацию')}</button>
      <small>{p.expiry>now&&!p.banned?(language==='en'?'Renewal is available after expiry.':'Продление доступно после окончания срока.'):s.config?.paused?(language==='en'?'Contract paused.':'Контракт приостановлен.'):p.active!==0||p.pending!=='0'||pending?(language==='en'?'Wait for the pending operation.':'Дождитесь завершения текущей операции.'):!canSend?(language==='en'?'Waiting for fresh verified data.':'Ожидаем актуальные проверенные данные.'):p.expiry<=now&&BigInt(s.reserve||'0')<20000000000n?(language==='en'?'Insufficient GLC reserve.':'Недостаточно GLC в резерве.'):(language==='en'?'The wallet attaches the fee + 0.05 TON for contract execution.':'Кошелёк отправит комиссию + 0,05 TON на выполнение контракта.')}</small>
    </div>
    {p.eligible>0&&<p>{language==="en"?"Eligible from round ":"Допуск с раунда "}{p.eligible}</p>}</section><section className="card stack"><h2>{language==="en"?"Fund stake":"Пополнение залога"}</h2><label>{language==="en"?"GLC deposit":"Депозит GLC"}<input value={deposit} onChange={e=>setDeposit(e.target.value)} inputMode="decimal"/></label><button disabled={!canSend||!s.ownerJetton} onClick={()=>void send(()=>takeDeposit(false),{field:'stake',minimum:(BigInt(p.stake)+amount(deposit)).toString()})}>{language==="en"?"Top up stake with test GLC":"Пополнить залог тестовыми GLC"}</button></section>
 <section className="card stack round-card">
    <h2>{language==="en"?"20-minute round":"Раунд каждые 20 минут"}</h2>
    <div className="round-info">
        <div><small>{language==="en"?"Round":"Раунд"}</small><strong>{r?.id??(s.chain&&s.chain.authorized>s.chain.finalized?s.chain.authorized:(language==='en'?"Waiting for launch":"Ожидание запуска"))}</strong></div>
        <div><small>{language==="en"?"Rewards":"Награды"}</small><strong>{language==="en"?"Win +10 GLC · loss +0.01 Luck":"Победа +10 GLC · проигрыш +0.01 Luck"}</strong></div>
    </div>
    {poolContribution>0n&&<p>{language==='en'?'Refundable round gas contribution: ':'Взнос на газ раунда с возвратом остатка: '}{fmt(String(poolContribution))} TON. {language==='en'?'Unused funds returned after finalization, independently of TON Storage. VRF and signature are separate transactions.':'Остаток возвращается автоматически после финализации, не ожидая TON Storage. VRF и подпись — отдельные транзакции.'}</p>}<details className="round-rules">
        <summary>{language==="en"?"Rewards and round rules":"Награды и правила раунда"}</summary>
        <p className="muted">{language==="en"?"Winning halves Luck Level. Losing adds 0.01. Missing an entered round subtracts 0.005. A silent selected validator is excluded for 128 rounds. Maximum Luck Level is 3.":"При победе Luck Level уменьшается вдвое. При проигрыше +0.01 пункта. Пропуск заявленного раунда −0.005. Молчание выбранного валидатора исключает его на 128 раундов. Максимум Luck Level — 3."}</p>
    </details><p><strong>{phaseText}</strong></p>{s.chain?.finalized!==undefined&&<p>{language==="en"?"Last finalized: ":"Последний завершённый: "}{s.chain.finalized||'—'}</p>}{seenAt>0&&<small>{language==="en"?"Updated: ":"Обновлено: "}{time(Math.floor(seenAt/1000))}{tr(" МСК")}</small>}{r&&f?<><p>{time(r.start)}–{time(r.end)}{tr(" МСК")} · {r.count} {language==='en'?'entries':'заявок'}, {r.verifiedCount} {language==='en'?'confirmed':'подтверждено'}</p><p>{language==="en"?"Entries until ":"Заявки до "}{time(r.end-600)} MSK. {language==='en'?'Verification':'Верификация'} {fmt(f.verification)} TON, {language==='en'?'entry':'участие'} {fmt(f.entry)} TON + {fmt(f.protocol)} GLC; {language==='en'?'stake from':'залог от'} {fmt(f.minimum)} GLC {language==='en'?'plus fee.':'плюс комиссия.'}</p><button disabled={!canSend||!canJoin||BigInt(p.stake)<BigInt(f.minimum)+BigInt(f.protocol)||BigInt(s.reserve||'0')<10000000000n} onClick={()=>void send(()=>{const pub=Buffer.from(vrfPublicKey(key(true)));return msg(s.vault,op(6).storeUint(r.id,32).storeBuffer(pub).storeUint(BigInt(f.entry),64).storeUint(BigInt(f.protocol),120),BigInt(f.entry)+220000000n+poolContribution)},undefined,undefined,r.end-600)}>{language==="en"?"Enter round":"Подать заявку"}</button>{(!canSend||!canJoin||BigInt(p.stake)<BigInt(f.minimum)+BigInt(f.protocol)||BigInt(s.reserve||'0')<10000000000n)&&<small>{!canSend?(pending?(language==='en'?'Waiting for transaction reconciliation.':'Ожидаем сверки транзакции.'):(language==='en'?'Waiting for a fresh verified state.':'Ожидаем актуальные проверенные данные.')):p.active===r.id?(language==='en'?'Entry already submitted.':'Заявка уже подана.'):now<r.start?(language==='en'?'Entries not open yet.':'Приём заявок ещё не начался.'):now>=r.end-600-20||r.phase!==0?(language==='en'?'Entries closed.':'Приём заявок завершён.'):p.banned||p.eligible>r.id?(language==='en'?'Participation is restricted.':'Участие временно ограничено.'):p.expiry<=now?(language==='en'?'Verification required.':'Сначала пройди верификацию.'):p.pending!=='0'||p.active!==0?(language==='en'?'Pending operation.':'Есть незавершённая операция.'):BigInt(p.stake)<BigInt(f.minimum)+BigInt(f.protocol)?(language==='en'?'Insufficient stake.':'Недостаточный залог.'):(language==='en'?'Reward reserve is insufficient.':'Недостаточный резерв наград.')}</small>}<a target="_blank" rel="noreferrer" href={link(r.address)}>{language==="en"?"Round contract ↗":"Контракт раунда ↗"}</a></>:s.incomplete||!!s.chain&&s.chain.authorized>s.chain.finalized||!!journal?.admission&&pending?<><p>{language==='en'?'Waiting for confirmed round state. Do not pay again.':'Ожидаем подтверждённое состояние раунда. Повторная оплата не нужна.'}</p>{refreshButton}</>:<><p>{s.launchPending?(language==='en'?'Waiting for the first entry confirmation.':'Ожидаем подтверждения первой заявки.'):(language==='en'?'Rounds are started by the first participant in a 20-minute slot.':'Раунд запускает первый участник в каждом 20-минутном слоте.')}</p><p>{language==='en'?'Entry window: ':'Окно запуска: '}{time(slotStart)}–{time(slotStart+300)}{tr(" МСК")}. {language==='en'?'Initial attached amount: ':'Прикрепляется '}{fmt(String(450000000n+poolContribution))} TON.</p>{!canLaunch&&<small>{s.launchPending?(language==='en'?'Initial grant is pending.':'Ожидается подтверждение первой заявки.'):!s.config?.bound||s.config.paused?(language==='en'?'Vault unavailable.':'Контракт недоступен.'):s.chain?.authorized!==s.chain?.finalized?(language==='en'?'Previous round is not finalized.':'Предыдущий раунд ещё не завершён.'):p.banned||p.expiry<=now?(language==='en'?'Verification required.':'Пройдите верификацию в профиле.'):p.eligible>slot?(language==='en'?'Participation restricted until slot ':'Участие ограничено до слота ')+p.eligible:p.active!==0||p.pending!=='0'?(language==='en'?'Pending operation.':'Есть незавершённая операция.'):BigInt(p.stake)<10010000000n?(language==='en'?'Insufficient stake.':'Недостаточный залог.'):BigInt(s.reserve||'0')<10000000000n?(language==='en'?'Insufficient reward reserve.':'Недостаточный резерв наград.'):(language==='en'?'Next launch window: ':'Следующее окно запуска: ')+time(slotStart+1200)+tr(" МСК")}</small>}<button disabled={!canSend||!canLaunch} onClick={()=>void send(()=>{const pub=Buffer.from(vrfPublicKey(key(true,slot)));return msg(s.vault,op(24).storeUint(slot,32).storeBuffer(pub).storeUint(50000000n,64).storeUint(10000000n,120),450000000n+poolContribution)},undefined,undefined,slotStart+300)}>{language==='en'?'Start round and enter':'Запустить раунд и подать заявку'}</button>{blockedNotice(sendBlock)}</>}
 {r?.pool&&<div className="stack">{r.pool.state<2&&BigInt(r.pool.balance)<250000000n+BigInt(r.count)*15000000n&&<p className="vrf-alert">{tr("В Gas Pool мало TON; завершение может потребовать дополнительных средств. Пополнение только вручную.")}</p>}<p>{language==='en'?'Round Gas Pool balance: ':'Баланс Gas Pool раунда: '}<strong>{fmt(r.pool.balance)} TON</strong></p>
 {m?.pk&&BigInt(m.pk)>0n&&r.pool.state<2&&<details><summary>{language==='en'?'Optional gas top-up':'Дополнительный взнос, если не хватает газа'}</summary><label>TON<input inputMode="decimal" value={gasTopup} onChange={e=>setGasTopup(e.target.value)}/></label><p>{language==='en'?'0.05 TON execution allowance; remaining credit participates in proportional refunds. No automatic debit.':'0,05 TON на выполнение; остаток увеличивает вашу долю возврата. Автоматического списания нет.'}</p><button disabled={!canSend} onClick={()=>void send(()=>{const n=amount(gasTopup);if(n<200000000n||n>100000000000n)throw Error('0.2–100 TON');if(!confirm(tr("Пополнить Gas Pool раунда на ")+fmt(String(n))+' TON?'))throw Error('Отменено');return msg(r.address,op(28),n)})}>{language==='en'?'Top up Gas Pool':'Пополнить Gas Pool'}</button></details>}</div>}
 {p.active!==0&&p.pending!=='0'&&<p>{language==="en"?"Waiting for entry confirmation.":"Ожидаем подтверждения заявки."}</p>}</section>
 {owner&&s&&<details className="card stack"><summary>{tr("Возвраты TON и восстановление Gas Pool")}</summary><label>{tr("Номер раунда")}<input inputMode="numeric" value={auditId} onChange={e=>setAuditRound(e.target.value)}/></label>{refundReport?.round===Number(auditId)&&<><p>{tr("Сверка: ")}{refundReport.status==='confirmed'?tr("завершена"):refundReport.status==='settlement-pending'?tr("ожидаем расчёта"):refundReport.status==='not-checked'?tr("ожидаем проверки"):tr("проверяем переводы")}</p>{refundReport.transfers?.map((t:any)=><p key={t.hash}>{t.status==='credited'?tr("Зачислено: ")+fmt(t.credited)+' TON':tr("Отправлено: ")+fmt(t.amount)+tr(" TON; проверяем поступление")} {t.transaction&&<a target="_blank" rel="noreferrer" href={link(owner)}>{tr("История кошелька")}</a>}</p>)}{refundReport.status==='confirmed'&&!refundReport.transfers?.length&&<small>{tr("Подтверждённого возврата для этого кошелька нет.")}</small>}</>}<button className="secondary" onClick={()=>void checkRecovery()}>{tr("Проверить Gas Pool")}</button>{recoveryPlan?.round===Number(auditId)&&<><p>{tr("Баланс: ")}{fmt(recoveryPlan.balance)}{tr(" TON · недостача (оценка): ")}{fmt(recoveryPlan.shortage)} TON</p>{recoveryPlan.action&&<button disabled={!canSend} onClick={()=>void send(async()=>{const d=await getRecovery();if(!d.member||![28,29,30].includes(d.action)||d.action!==recoveryPlan.action||BigInt(d.value)>BigInt(recoveryPlan.value)||BigInt(d.value)>100000000000n)throw Error('Условия изменились, проверьте Gas Pool ещё раз');if(!confirm(tr("Прикрепить ")+fmt(d.value)+tr(" TON для восстановления? Часть или вся сумма может быть потрачена на газ.")))throw Error('Отменено');return msg(d.address,op(d.action),BigInt(d.value));})}>{tr("Помочь завершить раунд (")}{fmt(recoveryPlan.value)} TON)</button>}</>}{auditErr&&<small>{localizeMessage(language,auditErr)}</small>}</details>}
 {owner&&s&&<details className="card stack"><summary>{tr("Защита VRF-ключа · раунд ")}{r?.id??slot}</summary>
 <small>{tr("Необязательно. Сохраните ключ, чтобы продолжить участие и подписать блок на другом устройстве. Придумайте пароль от 12 символов и сохраните его отдельно.")}</small>
 <label>{tr("Пароль резервной копии")}<input type="password" autoComplete="off" value={backupPassword} onChange={e=>setBackupPassword(e.target.value)}/></label>
 <button className="secondary" disabled={backupBusy||backupPassword.length<12} onClick={()=>void transferVrf(false,!!cloudApi())}>{tr("Создать резервную копию")}</button>
 <button className="secondary" disabled={backupBusy||backupPassword.length<12||(!cloudApi()&&!backupText)} onClick={()=>void transferVrf(true,!!cloudApi())}>{tr("Восстановить ключ")}</button>
 <small>{cloudApi()?tr("Копия шифруется на устройстве и хранится в Telegram. Для восстановления нужны тот же Telegram, кошелёк и пароль."):tr("Telegram CloudStorage недоступно. Используйте зашифрованный текст в дополнительных настройках.")}</small>
 <details open={!cloudApi()||undefined}><summary>{tr("Дополнительные настройки")}</summary><label>{tr("Зашифрованная копия (ручной перенос)")}<textarea aria-label={tr("Зашифрованная копия")} value={backupText} onChange={e=>setBackupText(e.target.value)} rows={3}/></label>
 <button className="secondary" disabled={backupBusy||backupPassword.length<12} onClick={()=>void transferVrf(false)}>{tr("Создать текстовую копию")}</button>
 <button className="secondary" disabled={backupBusy||backupPassword.length<12||!backupText} onClick={()=>void transferVrf(true)}>{tr("Восстановить из текста")}</button>
 {cloudApi()&&<button className="secondary" disabled={!cloudEnabled&&backupPassword.length<12} onClick={()=>{if(cloudEnabled){cloudSession.current=null;setCloudEnabled(false)}else{cloudSession.current={owner,password:backupPassword};setCloudEnabled(true);setBackupPassword('');setBackupNotice('Автокопирование включено до закрытия приложения. Если сохранить ключ не удастся, заявка не будет отправлена.')}}}>{cloudEnabled?tr("Отключить автокопирование"):tr("Включить автокопирование на эту сессию")}</button>}</details>
 {backupNotice&&<small role="status">{localizeMessage(language,backupNotice)}</small>}</details>}
 {a&&m&&r&&<section className="card stack"><h2>VRF: {a.stage}/11</h2><progress max={11} value={a.stage}/><p>{language==="en"?"Block seed #":"Seed блока #"}{m.seq}</p><a href={link(a.address)} target="_blank" rel="noreferrer">{language==="en"?"VRF contract ↗":"Контракт VRF ↗"}</a>{a.stage>=2&&<p style={{overflowWrap:'anywhere'}}>Seed: {hex(a.seed)}</p>}{!m.accepted&&(a.stage<2?<p>{language==='en'?'Keeper is preparing the fixed seed.':'Keeper автоматически готовит seed.'}</p>:a.stage===2?<><button disabled={!!vrfBlocked} onClick={()=>void send(vrfStep,undefined,r.id,r.end,true)}>{language==='en'?'Confirm VRF once (0.5 TON attached)':'Подтвердить VRF (0,5 TON с возвратом остатка)'}</button>{blockedNotice(vrfBlocked)}</>:<p>{language==='en'?'Automatic on-chain verification. Do not resend.':'Автоматическая проверка в контракте. Не отправляйте повторно.'}</p>)}{m.accepted&&<p>{language==="en"?"VRF accepted by the round registry.":"VRF принят реестром раунда."}</p>}</section>}
 {p.pending!=='0'&&p.active===0&&<section className="card stack"><h2>{language==='en'?'Payout pending reconciliation':'Выплата ожидает сверки'}</h2><p>Query ID: {p.pending}</p><p>{language==='en'?'Keeper will check delivery on-chain. Do not repeat the withdrawal.':'Keeper проверит доставку токенов в блокчейне. Не повторяйте вывод.'}</p></section>}
 {r&&r.phase>=1&&<section className="card stack"><h2>{language==='en'?'Signing eligibility':'Допуск к подписи'}</h2><p>{language==='en'?'Entries: ':'Заявок: '}{r.count} · {language==='en'?'VRF confirmed: ':'VRF подтверждено: '}{r.verifiedCount}</p><p>{language==='en'?'Excluded (VRF not confirmed): ':'Не допущено (VRF не подтверждён): '}{Math.max(0,r.count-r.verifiedCount)}</p>{m&&m.pk!=='0'&&!m.accepted&&<p>{language==='en'?'Your VRF was not accepted before the deadline; no signature is required.':'Ваш VRF не был принят до конца раунда. Подпись от вас не требуется.'}</p>}{m?.accepted&&!g&&r.phase!==3&&<p>{language==='en'?'Your VRF is accepted. Waiting for the on-chain signing window.':'Ваш VRF принят. Ожидаем открытия окна подписи в контракте.'}</p>}</section>}
 {groupCard}
 {s&&s.owner===owner&&<MyVrfPackets key={s.vault+owner} owner={owner} vault={s.vault} round={r?.id} en={language==='en'}/>}
 </>}
 <Stage2Tasks profile={social} language={language}/>
 
 {!owner&&<section className="card stack"><h2>{language==="en"?"How to participate":"Как участвовать"}</h2><p>{language==="en"?"Connect a separate test TON wallet, verify and enter the round.":"Подключите отдельный тестовый TON-кошелёк, пройдите проверку и подайте заявку на раунд."}</p></section>}
 </div>
 {page==='rewards'&&<div className="stack"><section className="card balance">
    <div className="balance-main">
        <div>
            <h2 className="balance-label">{language==="en"?"Your accumulated rewards":"Ваши накопленные награды"}</h2>
            <p className="balance-amount">{p?fmt(p.earned):"—"} <span>GLC</span></p>
        </div>
        <span className="coin-disc"><Trophy size={24}/></span>
    </div>
    {p?<p className="muted">{language==="en"?"Stake: ":"Залог: "}{fmt(p.stake)} GLC</p>:<p>{language==="en"?"Connect a test wallet on Home.":"Подключите тестовый кошелёк на главной."}</p>}
</section>
{p&&<section className="card stack">
    <h2>{language==="en"?"Your Luck Level":"Ваш уровень удачи"}</h2>
    <div className="luck-panel">
        <strong className="luck-value">{(p.luck/1000).toFixed(3)} <small>{language==="en"?"/ 3 points":"/ 3 пункта"}</small></strong>
        <progress max={3000} value={p.luck}/>
    </div>
    <div className="inset luck-reference">
        <div><small>{language==="en"?"After a loss":"За проигрыш"}</small><strong>{language==="en"?"+0.01 points":"+0.01 пункта"}</strong></div>
        <div><small>{language==="en"?"After a win":"При победе"}</small><strong>{language==="en"?"Level × 0.5":"Уровень × 0.5"}</strong></div>
        <div><small>{language==="en"?"Win streak":"Серия побед"}</small><strong>{p.streak}</strong></div>
        <div><small>{language==="en"?"Violations":"Нарушения"}</small><strong>{p.silences}</strong></div>
    </div>
</section>}{s?.config?.bound&&p&&<> <section className="card stack"><h2>{language==="en"?"Withdrawal":"Вывод"}</h2><small>{tr("Остаток лимита за сутки (UTC): ")}{fmt(String(withdrawRemaining))} / 5000 GLC</small><label>{language==="en"?"GLC amount":"Сумма GLC"}<input value={withdraw} onChange={e=>setWithdraw(e.target.value)} inputMode="decimal"/></label><button disabled={!canSend||!!s?.config?.paused||p.active!==0||p.pending!=='0'||BigInt(p.earned)<10000000000n||withdrawRemaining<10000000000n} onClick={()=>void send(()=>{const n=amount(withdraw);if(n<10000000000n||n>BigInt(p.earned)||n>withdrawRemaining)throw Error('От 10 GLC, не больше баланса и остатка суточного лимита');return msg(s.vault,op(8).storeUint(n,120),poolContribution>0n?370000000n:270000000n)})}>{language==="en"?"Withdraw rewards (minimum 10)":"Вывести награды (от 10)"}</button><button disabled={!canSend||!!s?.config?.paused||p.active!==0||p.pending!=='0'} onClick={()=>void send(()=>{const n=amount(withdraw);if(n>BigInt(p.stake))throw Error('Недостаточно залога');return msg(s.vault,op(9).storeUint(n,120),poolContribution>0n?370000000n:270000000n)})}>{language==="en"?"Return stake":"Вернуть залог"}</button>{p.pending!=='0'&&<p>{language==="en"?"Operation #":"Операция #"}{p.pending}{tr(" ожидает подтверждения. Не повторяйте.")}</p>}</section>
</>}</div>}
 {(page==='blocks'||visitedBlocks)&&<div className="stack" style={{display:page==='blocks'?undefined:'none'}}><Stage2History language={language} visible={page==='blocks'} owner={owner}/><section className="card stack"><h1>{language==="en"?"Blocks":"Блоки"}</h1>{s?.chain?<><p>{language==="en"?"Last finalized round: ":"Последний завершённый раунд: "}<strong>{s.chain.finalized||'—'}</strong></p><p>{language==="en"?"Chain head":"Голова цепочки"}</p><code className="mono wrap">{s.chain.head==='0'?(language==='en'?"No published blocks":"Нет опубликованных блоков"):hex(s.chain.head)}</code><a href={link(s.vault)} target="_blank" rel="noreferrer">{language==="en"?"Vault contract ↗":"Контракт учёта ↗"}</a></>:<p>{language==="en"?"Connect a test wallet to view the state.":"Подключите тестовый кошелёк для просмотра состояния."}</p>}</section>{r&&<section className="card stack"><h2>{language==="en"?"Round ":"Раунд "}{r.id}</h2><p>{phaseText}</p><p>{r.count}{tr(" заявок · ")}{r.verifiedCount}{tr(" подтверждено")}</p><a href={link(r.address)} target="_blank" rel="noreferrer">{language==="en"?"Round contract ↗":"Контракт раунда ↗"}</a></section>}{groupCard}<section className="card stack"><h2>{language==="en"?"Verify result":"Проверка результата"}</h2><p>{tr("История раундов читается из TON. Полные криптографические архивы будут доступны после подключения TON Storage.")}</p><button className="secondary" onClick={()=>navigate('home')}>{language==="en"?"Open VRF on Home":"Открыть VRF на главной"}</button></section></div>}
 {page==='more'&&<div className="stack"><button className="secondary" onClick={()=>{void social.refresh();setRefreshId(x=>x+1)}}><RefreshCw size={16}/>{language==="en"?"Refresh data":"Обновить данные"}</button>
 <Stage2Social profile={social} language={language} changeLanguage={changeLanguage} onTutorial={()=>{setTutorialPage(0);setTutorialOpen(true)}}/>
 </div>}
 {(page==='admin'||visitedAdmin)&&canViewAdmin&&<div className="stack" style={{display:page==='admin'?undefined:'none'}}><Stage2Admin key={owner+':'+social.data?.adminRole} language={language} owner={owner} vault={vaultId} verified={isViewer||(isAdmin&&social.data?.adminRole==='owner'&&social.data?.wallet===owner)} visible={page==='admin'}/>{isViewer&&<section className="card stack"><p>{language==='en'?'Read-only administrator. Financial actions are unavailable.':'Администратор: только просмотр. Финансовые операции недоступны.'}</p></section>}


 {s?.config?.bound&&isAdmin&&!isViewer&&currentVerificationFee!==undefined&&<section className="card stack">
  <h2>{language==='en'?'Verification and renewal fee':'Комиссия за верификацию и продление'}</h2>
  <p>{language==='en'?'Current on-chain fee: ':'Текущая комиссия в блокчейне: '}<strong>{fmt(currentVerificationFee)} TON</strong></p>
  <label>{language==='en'?'New fee (0–100 TON)':'Новая комиссия (0–100 TON)'}<input inputMode="decimal" value={verificationFeeInput} placeholder={fmt(currentVerificationFee)} onChange={e=>setVerificationFeeInput(e.target.value)}/></label>
  <p className="muted">{language==='en'?'One fee for both actions. Network fees still apply.':'Единая комиссия для обеих операций. Сетевая комиссия оплачивается отдельно.'}</p>
  <button disabled={!canSend||nextVerificationFee===null||nextVerificationFee===BigInt(currentVerificationFee)} onClick={()=>void send(()=>{if(nextVerificationFee===null||!confirm((language==='en'?'Set verification fee to ':'Установить комиссию ')+fmt(nextVerificationFee.toString())+' TON?'))throw Error(language==='en'?'Cancelled':'Отменено');return msg(s.vault,op(21).storeUint(BigInt(currentVerificationFee),64).storeUint(nextVerificationFee,64),50000000n)})}>{language==='en'?'Save on-chain fee':'Сохранить комиссию'}</button>
 </section>}
 {s?.config?.bound&&p&&isAdmin&&!isViewer&&<section className="card stack">
    <h2>{language==="en"?"Reward reserve (admin)":"Резерв наград (админ)"}</h2>
    <p>{fmt(s.reserve)} GLC</p>
    <label>{language==="en"?"GLC amount":"Сумма GLC"}<input value={deposit} onChange={e=>setDeposit(e.target.value)} inputMode="decimal"/></label>
    {isAdmin&&<button disabled={!canSend||!s.ownerJetton} onClick={()=>void send(()=>takeDeposit(true),{field:'reserve',minimum:(BigInt(s.reserve||'0')+amount(deposit)).toString()})}>{language==="en"?"Fund test reward reserve":"Пополнить тестовый резерв наград"}</button>}</section>}
    {s?.config?.bound&&p&&isAdmin&&!isViewer&&<section className="card stack"><h2>{language==="en"?"Payout reconciliation (Testnet)":"Сверка выплат (Testnet)"}</h2><p>{language==="en"?"Only after independently checking the finalized Jetton transfer in an explorer; confirmation does not send another payout.":"Только после независимой проверки финализированного перевода Jetton в обозревателе; подтверждение не отправляет повторную выплату."}</p><label>Query ID<input value={query} onChange={e=>setQuery(e.target.value)}/></label><label>{language==="en"?"Confirmed transaction hash (64 hex)":"Хэш подтверждённой транзакции (64 hex)"}<input value={trace} onChange={e=>setTrace(e.target.value)}/></label><button disabled={!canSend||!/^\d+$/.test(query)||!(/^[a-fA-F0-9]{64}$/.test(trace))} onClick={()=>void send(()=>{if(!confirm(tr("Проверена финальная транзакция именно этой выплаты?")))throw Error('Отменено');return msg(s.vault,op(11).storeUint(BigInt(query),64).storeBuffer(Buffer.from(trace,'hex')),100000000n)})}>{language==="en"?"Confirm finalized payout":"Подтвердить финализированную выплату"}</button></section>}
 {s?.deployed&&poolContribution>0n&&isAdmin&&!isViewer&&<details className="card stack"><summary>{language==='en'?'Emergency operator rotation':'Аварийная смена ключа Keeper'}</summary><p>{tr("Только публичный ключ (64 hex). Сначала подтвердите новый ключ Vault, затем переназначьте незакрытые раунды. Закрытые выплаты не повторяются.")}</p><label>Public key<input value={newOperator} onChange={e=>setNewOperator(e.target.value)}/></label><button disabled={!canSend||!(/^[a-fA-F0-9]{64}$/.test(newOperator))||/^0+$/.test(newOperator)} onClick={()=>void send(()=>{if(!confirm(tr("Сменить ключ автоматизации Vault?")))throw Error('Отменено');return msg(s.vault,op(25).storeBuffer(Buffer.from(newOperator,'hex')),200000000n)})}>{tr("Сменить ключ Vault")}</button><label>Round ID<input value={rotateRound} onChange={e=>setRotateRound(e.target.value)}/></label><button disabled={!canSend||!/^\d{1,10}$/.test(rotateRound)||Number(rotateRound)>4294967295} onClick={()=>void send(()=>{if(!confirm(tr("Переназначить ключ конкретного раунда?")))throw Error('Отменено');return msg(s.vault,op(26).storeUint(Number(rotateRound),32),250000000n)})}>{tr("Обновить ключ раунда")}</button><small>{tr("Текущий: ")}{s.config?.operator}</small></details>}
 {s?.deployed&&<section className="card stack"><h2>{language==="en"?"Test mode":"Тестовый режим"}</h2><p>{language==="en"?"System operations are funded by participant round contributions.":"Системные операции выполняет Keeper за счёт взносов участников."}</p><p>{phaseText}</p></section>}
 </div>}
 {(tutorialOpen||!!social.data&&!social.data.onboarded)&&
 <Onboarding
 language={language}
 page={tutorialPage}
 busy={social.busy}
 canClose={true}
 setPage={setTutorialPage}
 setLanguage={next=>void changeLanguage(next)}
 complete={()=>{
  setTutorialOpen(false);
  if(social.data&&!social.data.onboarded)
   void social.update({action:"onboarding"})
 }}
 />}
 {versionChanged&&<section className="card stack"><p>{tr("Доступна новая версия приложения. Обновите после окончания операции.")}</p><button disabled={pending||busy} onClick={()=>location.reload()}>{tr("Обновить приложение")}</button></section>}{journalError&&<p role="alert" className="vrf-alert">{localizeMessage(language,journalError)}</p>}
 {pending&&<section className="card stack"><p>{verificationJournal(journal,s,vaultId)?(language==='en'?'Checking verified profile on-chain. Do not pay again.':'Проверяем верификацию непосредственно в контракте. Не оплачивайте повторно.'):received?(language==='en'?"Contract accepted the message. Checking state; payout is not yet confirmed.":"Сообщение принято контрактом. Сверяем состояние; это ещё не подтверждение выплаты…"):check?(language==='en'?"Waiting for TON confirmation. Do not resend.":"Ожидаем подтверждения TON. Не отправляйте повторно."):(language==='en'?"Send result unknown. Check wallet and contract history.":"Результат отправки неизвестен. Проверьте историю кошелька и контракта.")}</p>{refreshButton}{owner&&<a href={link(owner)} target="_blank" rel="noreferrer">{language==="en"?"Wallet history ↗":"История кошелька ↗"}</a>}<button className="secondary" disabled={busy||!journal||!s||s.stale||!!networkErr||now<journal.validUntil+120} onClick={()=>{if(journal&&confirm(tr("Срок сообщения истёк. Вы сверили историю кошелька И состояние контракта и убедились, что операция не ожидает исполнения?"))){finish(journal.id);setRefreshId(x=>x+1)}}} >{journal&&now<journal.validUntil+120?(language==='en'?'Unlock in ':'Сверка через ')+Math.max(0,journal.validUntil+120-now)+tr(" сек."):language==="en"?"Unlock after reconciliation":"Снять блокировку после сверки"}</button></section>}
 {networkErr&&<p className="vrf-alert">{localizeMessage(language,networkErr)}</p>}{err&&<p className="vrf-alert" role="alert">{localizeMessage(language,err)}</p>}</main>      <nav className="navigation" aria-label={tr("Основная навигация")}>
        {[
          { path: '/', name: tr('Главная'), icon: Home },
          { path: '/rewards', name: tr('Награды'), icon: Trophy },
          { path: '/history', name: tr('Блоки'), icon: Layers },
          { path: '/more', name: tr('Ещё'), icon: MoreHorizontal },
          ...(canViewAdmin ? [{ path: '/admin', name: tr('Админ'), icon: Shield }] : []),
        ].map(({ path, name, icon: Icon }) => (
          <a
            key={path}
            href={path}
            aria-current={tab === path ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              navigatePath(path);
            }}
          >
            <Icon size={20} />
            <span>{name}</span>
          </a>
        ))}
      </nav>
</div>
}
