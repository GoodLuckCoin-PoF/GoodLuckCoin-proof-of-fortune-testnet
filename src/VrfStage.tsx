import {useEffect,useState} from 'react';
import {TonConnectButton,useTonConnectUI,useTonWallet} from '@tonconnect/ui-react';
import {Address,beginCell,Cell,contractAddress,storeStateInit} from '@ton/core';
import {Buffer} from 'buffer';
import {vrfProve,vrfPublicKey,vrfVerify} from './vrf.mjs';
import './vrf-stage.css';

type Status={lastTx?:string|null;stage:number;deployed:boolean;seq?:number;pk?:string;seed?:string;blockHash?:string;proof?:string;output?:string};
type Artifact={codeBoc:string;codeHash:string};
const hex=(b:Uint8Array)=>Buffer.from(b).toString('hex');
const roundNow=()=>Math.floor((Date.now()+3*3600000)/43200000);
const steps=['Регистрация ключа','Ожидание целевого блока','Расчёт VRF на устройстве','Проверка публичного ключа','Проверка точки доказательства','Hash-to-curve','Расчёт sB','Расчёт cY','Расчёт sH','Расчёт cGamma','Сверка доказательства и выхода','VRF подтверждён'];
const keyName=(owner:string,round:number)=>'glc-vrf-testnet-v2:'+owner+':'+round;
function getKey(owner:string,round:number,create:boolean):Uint8Array{
 const name=keyName(owner,round),old=localStorage.getItem(name);
 if(old!==null){if(!/^[0-9a-f]{64}$/.test(old))throw Error('Локальный VRF-ключ повреждён. Не заменяйте его в текущем раунде.');return Buffer.from(old,'hex');}
 if(!create)throw Error('VRF-ключ отсутствует на этом устройстве. Продолжите на том, где регистрировали ключ.');
 const secret=crypto.getRandomValues(new Uint8Array(32));localStorage.setItem(name,hex(secret));return secret;
}
function errorMessage(e:unknown){const msg=e instanceof Error?e.message:String(e);return /load failed|failed to fetch|networkerror/i.test(msg)?'Ошибка связи с сетью. Проверьте транзакцию перед повторной отправкой.':msg;}
const QA_ROUND=4294967295;
export function VrfStage({embedded=false,negativeTest=false}:{embedded?:boolean;negativeTest?:boolean}={}){
 const wallet=useTonWallet(),[ui]=useTonConnectUI();
 useEffect(()=>{window.Telegram?.WebApp?.ready?.();window.Telegram?.WebApp?.expand?.();},[]);
 const [artifact,setArtifact]=useState<Artifact|null>(null),[round,setRound]=useState(()=>negativeTest?QA_ROUND:roundNow()),[status,setStatus]=useState<Status|null>(null),[head,setHead]=useState<number|null>(null),[err,setErr]=useState(''),[networkErr,setNetworkErr]=useState(''),[busy,setBusy]=useState(false),[pending,setPending]=useState(false),[preview,setPreview]=useState<{proof:string;output:string}|null>(null);
 const isTestnet=wallet?.account.chain==='-3';
 const owner=wallet&&isTestnet?Address.parse(wallet.account.address):null;
 const init=owner&&artifact?{code:Cell.fromBase64(artifact.codeBoc),data:beginCell().storeAddress(owner).storeUint(round,32).storeUint(0,8).storeUint(0,32).storeUint(0,256).storeUint(0,256).storeRef(beginCell().endCell()).storeRef(beginCell().endCell()).endCell()}:null;
 const address=init?contractAddress(0,init).toString({testOnly:true,bounceable:true}):null;
 useEffect(()=>{fetch('/vrf-attempt.json').then(r=>{if(!r.ok)throw Error('Нет артефакта контракта');return r.json()}).then(a=>{if(Cell.fromBase64(a.codeBoc).hash().toString('hex')!==a.codeHash)throw Error('Неверный хэш кода');setArtifact(a);}).catch(e=>setErr(errorMessage(e)));},[]);
 useEffect(()=>{
  setStatus(null);setPreview(null);setPending(false);setNetworkErr('');
  if(!address)return;
  let stopped=false;let timer:ReturnType<typeof setTimeout>;
  const refresh=async()=>{try{const r=await fetch('/api/vrf/status?address='+encodeURIComponent(address));const data=await r.json();if(!r.ok)throw Error(data.error);if(!stopped){setStatus(data);setNetworkErr('');}}catch(e){if(!stopped)setNetworkErr(errorMessage(e));}finally{if(!stopped)timer=setTimeout(refresh,6000);}};
  void refresh();return()=>{stopped=true;clearTimeout(timer)};
 },[address]);
 useEffect(()=>{setPending(false)},[status?.stage,status?.seq,status?.lastTx]);
 useEffect(()=>{
  setHead(null);if(status?.stage!==1||!address)return;
  let stopped=false;let timer:ReturnType<typeof setTimeout>;
  async function refresh(){try{const r=await fetch('/api/vrf/head');const d=await r.json();if(!stopped&&r.ok&&Number.isInteger(d.seq))setHead(d.seq);}catch{}finally{if(!stopped)timer=setTimeout(refresh,8000);}}
  timer=setTimeout(refresh,1000);return()=>{stopped=true;clearTimeout(timer)};
 },[address,status?.stage]);
 const ready=status?.stage===1&&status.seq!==undefined&&head!==null&&head>=status.seq+2&&head<status.seq+1500;
 const expired=status?.stage===1&&status.seq!==undefined&&head!==null&&head>=status.seq+1500;
 const calculate=()=>{
   if(!owner||!status?.seed||!status.pk||status.stage<2)throw Error('Seed ещё не получен.');
   if(!status.blockHash||status.seq===undefined)throw Error('Нет исходного хэша блока');
   const expected=beginCell().storeUint(0x474c4331,32).storeAddress(owner).storeUint(round,32).storeUint(status.seq,32).storeBuffer(Buffer.from(status.blockHash,'hex')).storeBuffer(Buffer.from(status.pk,'hex')).endCell().hash();
   if(hex(expected)!==status.seed)throw Error('Seed не соответствует данным заявки.');
   const secret=getKey(owner.toRawString(),round,false);
   if(hex(vrfPublicKey(secret))!==status.pk)throw Error('Ключ устройства не совпадает с зарегистрированным.');
   const packet=vrfProve(secret,Buffer.from(status.seed,'hex'));
   if(!vrfVerify(packet.publicKey,Buffer.from(status.seed,'hex'),packet.proof,packet.output))throw Error('Локальная проверка не прошла.');
   if(negativeTest){if(round!==QA_ROUND)throw Error('Контрольный тест разрешён только в отдельном раунде.');packet.output[0]^=1;}
   setPreview({proof:hex(packet.proof),output:hex(packet.output)});return packet;
 };
 async function send(){
  if(!owner||!init||!address||!status||busy||pending||status.stage>=11||(status.stage===1&&!ready))return;
  setBusy(true);setErr('');
  try{
    const stage=status.stage;let body=beginCell();
    if(stage===0){const key=getKey(owner.toRawString(),round,true);body.storeUint(1,32).storeBuffer(Buffer.from(vrfPublicKey(key)));}
    else if(stage===1)body.storeUint(2,32);
    else if(stage===2){const packet=calculate();body.storeUint(3,32).storeRef(beginCell().storeBuffer(Buffer.from(packet.proof)).endCell()).storeRef(beginCell().storeBuffer(Buffer.from(packet.output)).endCell());}
    else body.storeUint(4,32);
    setPending(true);
    await ui.sendTransaction({validUntil:Math.floor(Date.now()/1000)+120,network:'-3',from:owner.toRawString(),messages:[{address,amount:'500000000',payload:body.endCell().toBoc().toString('base64'),...(stage===0&&!status.deployed?{stateInit:beginCell().store(storeStateInit(init)).endCell().toBoc().toString('base64')}:{})}]});
  }catch(e){setErr(errorMessage(e));if(/reject|cancel/i.test(String(e)))setPending(false);}finally{setBusy(false);}
 }
 return <div className={embedded?"vrf-stage embedded":"vrf-stage"}>{!embedded&&<header><img src="/icon.png" alt="" width="52" height="52"/><div><h1>GoodLuckCoin</h1><span>Этап 1 · TON Testnet</span></div></header>}
 <section className="vrf-box"><h2>Proof of Fairness</h2><p>ECVRF-EDWARDS25519-SHA512-TAI. Ключ создаётся на устройстве, в TON отправляются только публичные данные.</p>{!embedded&&<TonConnectButton/>}
 {wallet&&!isTestnet&&<p className="vrf-alert">Переключите кошелёк на Testnet. Основная сеть отключена.</p>}
 {negativeTest&&<p className="vrf-alert">Контрольный отрицательный тест. Один бит VRF output намеренно изменяется после локальной проверки. Ожидаем отклонение последнего шага (exit 46), без перехода в 11/11.</p>}
 <label>{negativeTest?"Отдельный контрольный раунд":"Тестовый раунд (каждые 12 часов, МСК)"}<input type="number" min="0" max={negativeTest?QA_ROUND:QA_ROUND-1} value={round} disabled={negativeTest||busy||pending} onChange={e=>{const n=Number(e.target.value);if(!negativeTest&&Number.isInteger(n)&&n>=0&&n<QA_ROUND)setRound(n);}}/></label>
 {address&&<><small>Адрес попытки</small><code>{address}</code><a href={'https://testnet.tonviewer.com/'+address} target="_blank" rel="noreferrer">Проверить в TON Explorer ↗</a></>}
 </section>
 <section className="vrf-box"><h2>{status?steps[status.stage]||'Неизвестный статус':'Подключение к Testnet'}</h2>
 <progress max="11" value={status?.stage??0}/><p>Статус {status?.stage??'—'} / 11</p>
 {status?.seq!==undefined&&<p>Целевой masterchain-блок: #{status.seq}</p>}
 {status&&status.stage>=2&&<><small>Root hash целевого блока</small><code>{status.blockHash}</code><small>Индивидуальный seed · hash заявки и блока</small><code>{status.seed}</code></>}
 {status?.pk&&<><small>Публичный VRF-ключ</small><code>{status.pk}</code></>}
 {(preview||status?.proof)&&<><small>VRF proof (80 байт)</small><code>{status?.proof||preview?.proof}</code><small>VRF output (64 байта)</small><code>{status?.output||preview?.output}</code></>}
 {status?.stage===2&&<button className="vrf-secondary" disabled={busy||pending} onClick={()=>{try{calculate();setErr('')}catch(e){setErr(errorMessage(e))}}}>Вычислить локально</button>}
 {status&&status.stage<11&&<button onClick={send} disabled={!address||busy||pending||!isTestnet||(status.stage===1&&!ready)}>{busy?'Подтвердите в кошельке':pending?'Ожидаем сеть…':status.stage===0?'Зарегистрировать ключ':status.stage===1?(expired?'Окно фиксации истекло':ready?'Зафиксировать seed':'Ожидаем целевой блок…'):status.stage===2?(negativeTest?'Отправить неверный VRF-пакет':'Отправить VRF-пакет'):'Следующий шаг проверки'}</button>}
 {pending&&<button className="vrf-secondary" onClick={()=>setPending(false)}>Разблокировать после проверки транзакции</button>}
 {status?.stage===11&&<p className={negativeTest?"vrf-alert":"vrf-success"}>{negativeTest?"ОШИБКА: неверный результат принят. Не продолжать.":"Доказательство принято контрактом. Результат можно независимо проверить в обозревателе."}</p>}
 {negativeTest&&status?.stage===10&&<p className="vrf-alert">Последний шаг должен завершиться ошибкой 46. Подтвердите только тестовую транзакцию; затем проверяем exit code в TON Explorer, не повторяйте её.</p>}
 {status?.stage===1&&<><p>Текущий masterchain-блок: {head===null?'загрузка…':'#'+head}</p><p>{expired?'Попытка истекла. Выберите новый тестовый раунд.':ready?'Целевой блок доступен. Зафиксируйте seed при готовности.':'Контракт заранее зафиксировал следующий контрольный блок, кратный 100. Дождитесь его появления.'}</p><p>Хеш доступен в TVM до вытеснения из истории 16 контрольных блоков.</p></>}
 {networkErr&&<p className="vrf-alert" role="alert">{networkErr}</p>}{err&&<p className="vrf-alert" role="alert">{err}</p>}
 </section><footer>Только тестовая сеть. Каждая операция прикрепляет 0,5 тестового TON; контракт возвращает остаток за вычетом комиссий и резерва хранения. Реальные GLC, баланс, награды и вывод отключены. Не используйте кошелёк с реальными средствами.</footer></div>
}
