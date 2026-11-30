import {localizeMessage} from './i18n';
import {useEffect,useRef,useState} from 'react';
import {Copy,Download} from 'lucide-react';
export type Packet={owner:string;attempt:string;pk:string;seq:number;seed:string|null;blockHash:string|null;proof:string|null;output:string|null;luckMilli?:number;deposit?:string;fee?:string;admissionLt?:string;ordinal?:number;stage?:number;accepted?:boolean;proofValid?:boolean|null};
type Personal=Packet&{schema:string;network:string;vault:string;registry:string;round:number};
const validRaw=(x:string)=>/^0:[a-f0-9]{64}$/.test(x);
export function PacketFields({packet:p,en}:{packet:Packet;en:boolean}){
 const [notice,setNotice]=useState('');
 const tr=(ru:string,eng:string)=>en?eng:ru;
 async function copy(s:string){try{await navigator.clipboard.writeText(s);setNotice(tr('Скопировано','Copied'))}catch{setNotice(tr('Выделите текст вручную','Select and copy manually'))}}
 return <div className="stack">
 {([[tr("Кошелёк","Wallet"),p.owner],[tr("Публичный VRF-ключ","VRF public key"),p.pk],[tr("Блок seed / seqno","Seed block / seqno"),String(p.seq)],[tr("Хэш блока мастерчейна","Masterchain block hash"),p.blockHash],[tr("VRF seed","VRF seed"),p.seed],[tr("VRF-доказательство (80 байт)","VRF proof (80 bytes)"),p.proof],[tr("VRF-результат (64 байта)","VRF output (64 bytes)"),p.output],...(p.luckMilli!==undefined?[['LuckLevel',String(p.luckMilli/1000)],[tr("Вес","Weight"),String(1+p.luckMilli/1000)],[tr("Залог при допуске (nanoGLC)","Stake at admission (nanoGLC)"),p.deposit??null],[tr("Комиссия (nanoGLC)","Fee (nanoGLC)"),p.fee??null],[tr("LT транзакции допуска","Admission transaction LT"),p.admissionLt??null]]:[])] as [string,string|null][]).map(([k,v])=><div className="glc-proof-field" key={k}><small>{k}</small><code style={{overflowWrap:'anywhere',userSelect:'text'}}>{v||'—'}</code>{v&&<button className="secondary" onClick={()=>void copy(v)}><Copy size={14}/>{tr('Копировать','Copy')}</button>}</div>)}
 <a href={'https://testnet.tonviewer.com/'+encodeURIComponent(p.attempt)} target="_blank" rel="noreferrer">{tr('Контракт VRF','VRF contract')} ↗</a>
 {notice&&<small role="status">{localizeMessage(en?'en':'ru',notice)}</small>}
 </div>
}
export function JsonFallback({data,en}:{data:unknown;en:boolean}){
 const [show,setShow]=useState(false),[notice,setNotice]=useState('');
 const value=JSON.stringify(data,null,2);
 async function copy(){try{await navigator.clipboard.writeText(value);setNotice(en?'Copied':'Скопировано')}catch{setNotice(en?'Select the text manually':'Выделите текст вручную')}}
 return <div className="stack"><button className="secondary" onClick={()=>setShow(v=>!v)}>{show?(en?'Hide JSON':'Скрыть JSON'):(en?'Open JSON text':'Открыть JSON текстом')}</button>{show&&<><textarea readOnly value={value} rows={8} onFocus={e=>e.currentTarget.select()} style={{width:'100%',fontFamily:'monospace',fontSize:12}}/><button className="secondary" onClick={()=>void copy()}>{en?'Copy JSON':'Копировать JSON'}</button>{notice&&<small>{localizeMessage(en?'en':'ru',notice)}</small>}</>}</div>
}
export function MyVrfPackets({owner,vault,round,en}:{owner:string;vault:string;round?:number;en:boolean}){
 const [input,setInput]=useState(''),[data,setData]=useState<Personal|null>(null),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 const request=useRef(0);
 useEffect(()=>{request.current++;setData(null);setBusy(false);setErr('')},[owner,vault]);
 const tr=(ru:string,eng:string)=>en?eng:ru;
 const id=Number(input||round||0);
 function url(i:number){return '/api/stage2/vrf-packet?'+new URLSearchParams({round:String(i),owner,vault})}
 async function load(){
  const n=++request.current;setBusy(true);setErr('');setData(null);
  try{
   const res=await fetch(url(id),{signal:AbortSignal.timeout(90000),cache:'no-store'});
   if(res.status===404)throw Error(tr('В этом раунде пакет не найден. Проверьте номер раунда и контракт.','No packet for this round and vault.'));
   if(!res.ok)throw Error(tr('Testnet временно недоступен. Повторите запрос.','Testnet unavailable. Retry.'));
   const d:Personal=await res.json();
   if(d.schema!=='GLC-VRF-PACKET-V1'||d.vault!==vault||d.network!=='testnet'||d.round!==id||d.owner!==owner||!validRaw(d.attempt))throw Error('Packet mismatch');
   if(n===request.current)setData(d);
  }catch(e){if(n===request.current)setErr(String(e instanceof Error?e.message:e))}finally{if(n===request.current)setBusy(false)}
 }
 if(!validRaw(owner)||!validRaw(vault))return null;
 return <section className="card stack"><h2>{tr('Мои VRF-пакеты','My VRF packets')}</h2><small>{tr('Текущий или прежний раунд этого контракта. Данные читаются из блокчейна, приватный ключ не выгружается.','Current or past round of this vault. On-chain data only, no private key.')}</small>
 <label>{tr('Номер раунда','Round ID')}<input inputMode="numeric" value={input} placeholder={String(round||'')} onChange={e=>{request.current++;setBusy(false);setData(null);setErr('');setInput(e.target.value)}}/></label>
 <button className="secondary" disabled={busy||!Number.isSafeInteger(id)||id<1||id>4294967295} onClick={()=>void load()}>{busy?tr('Читаем Testnet…','Reading Testnet…'):tr('Показать VRF-пакет','Show VRF packet')}</button>
 {err&&<small role="alert">{localizeMessage(en?'en':'ru',err)}</small>}
 {data&&<><strong>VRF: {data.stage}/11 · {data.accepted?tr('Принят реестром','Accepted by registry'):tr('Не принят реестром','Not accepted by registry')}</strong><small>{data.proofValid===true?tr('Криптографическая проверка пройдена','Cryptographic verification passed'):data.proofValid===false?tr('Доказательство не прошло проверку','Proof failed verification'):tr('Доказательство ещё не отправлено','Proof not submitted yet')}</small><PacketFields packet={data} en={en}/><a className="button secondary" href={url(data.round)+'&download=1'} download><Download size={16}/>{tr('Скачать мой VRF-пакет (JSON)','Download my packet (JSON)')}</a><JsonFallback data={data} en={en}/></>}
 </section>
}
