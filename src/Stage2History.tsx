import {Stage25Merkle} from './Stage25Merkle';
import {useEffect,useState,useRef,useMemo} from 'react';
import {Search,Layers,RefreshCw,ChevronDown,Copy,Download,Users} from 'lucide-react';
import {localizeMessage,type Language} from './i18n';
type Member={wallet:string;luckMilli:number;output:string;pk:string;seq:number};
type Block={index:number;hash:string;parent:string;signed:string;bag:string|null;winner:string;winnerRaw:string;participants:number;members:Member[]};
type Round={id:number;address:string;start:number;end:number;count:number;verified:number;phase:number;pool?:{state:number;total:string;refund:string;due:string;paid:string};blocks:Block[]};
type Data={stale?:boolean;snapshotAt?:number;network:string;vault:string;finalized:number;head:string;rounds:Round[];next:number|null};
const compact=(s:string)=>s?s.slice(0,8)+'…'+s.slice(-8):'—';
const viewer=(a:string)=>'https://testnet.tonviewer.com/'+encodeURIComponent(a);
const csv=(s:unknown)=>'"'+String(s??'').replaceAll('"','""')+'"';
export function Stage2History({language,visible=true,owner}:{language:Language;visible?:boolean;owner?:string}){
 const en=language==='en',tr=(ru:string,eng:string)=>en?eng:ru;
 const [data,setData]=useState<Data|null>(null),[query,setQuery]=useState(''),[validator,setValidator]=useState(''),[round,setRound]=useState(''),[grouped,setGrouped]=useState(true),[error,setError]=useState(''),[busy,setBusy]=useState(false),[open,setOpen]=useState<Set<string>>(new Set()),[people,setPeople]=useState<Set<string>>(new Set()),[copied,setCopied]=useState('');
 const lock=useRef(false),active=useRef(true);
 const latest=useRef(0);
 async function load(before?:number){
  if(lock.current)return;lock.current=true;setBusy(true);setError('');
  try{
   const response=await fetch('/api/stage2/history'+(before?'?before='+before:''),{cache:'no-store',signal:AbortSignal.timeout(90000)});
   const d:Data=await response.json();if(!response.ok||d.network!=='testnet'||!Array.isArray(d.rounds))throw Error();
   if(active.current){latest.current=Date.now();setData(prev=>{if(!prev||prev.vault!==d.vault)return d;const rounds=new Map(prev.rounds.map(r=>[r.id,r]));for(const r of d.rounds)rounds.set(r.id,r);return {...(before?prev:d),next:before?d.next:d.rounds.some(r=>prev.rounds.some(x=>x.id===r.id))&&prev.rounds.length>d.rounds.length?prev.next:d.next,rounds:[...rounds.values()].sort((a,b)=>b.id-a.id).slice(0,300)};});}
  }catch{if(active.current)setError(tr('История временно недоступна. Повторите запрос.','History unavailable. Try again.'))}
  finally{lock.current=false;if(active.current)setBusy(false)}
 }
 useEffect(()=>{active.current=true;return()=>{active.current=false}},[]);
 useEffect(()=>{if(!visible)return;if(Date.now()-latest.current>30000)void load();const timer=setInterval(()=>{if(!document.hidden)void load()},45000);return()=>clearInterval(timer)},[visible]);
 const date=(n:number)=>new Date(n*1000).toLocaleString(en?'en-GB':'ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'});
 const matches=(s:string,q:string)=>s.toLowerCase().includes(q.trim().toLowerCase());
 const groups=useMemo(()=> (data?.rounds||[]).filter(r=>matches(String(r.id),round)).map(r=>({...r,blocks:r.blocks.filter(b=>matches(r.id+'/'+(b.index+1)+' '+b.hash,query)&&matches(b.winner+' '+b.winnerRaw+' '+(b.members||[]).map(m=>m.wallet+' '+m.pk).join(' '),validator))})).filter(r=>r.blocks.length||(!query&&!validator&&!r.blocks.length&&!(data?.rounds.find(x=>x.id===r.id)?.blocks.length))),[data,query,validator,round]);
 const ton=(n:string)=>{const x=BigInt(n);return (x/1000000000n).toString()+'.'+(x%1000000000n).toString().padStart(9,'0').replace(/0+$/,'').padEnd(2,'0')};
 const refundInfo=(r:Round)=>r.pool&&<div className="stack"><small>{tr('Газовый пул','Gas pool')}: {ton(r.pool.total)} TON · {r.pool.state===3?tr('Возврат завершён','Refund completed'):r.pool.state===2?tr('Выплачивается','Paying refunds'):tr('Ожидает автоматического возврата','Waiting for automatic refund')}</small>{r.pool.state>=2&&<small>{tr('Всего отправлено участникам','Total sent to members')}: {ton(r.pool.paid)} TON · {tr('Осталось выплатить','Pending')}: {ton(r.pool.due)} TON</small>}</div>;
 const rows=groups.flatMap(r=>r.blocks.map(b=>({r,b})));
 function toggle(set:React.Dispatch<React.SetStateAction<Set<string>>>,id:string){set(prev=>{const n=new Set(prev);n.has(id)?n.delete(id):n.add(id);return n})}
 function exportRows(format:'json'|'csv'){
  const content=format==='json'?JSON.stringify({network:'testnet',scope:'loaded filtered rounds',rounds:groups},null,2):[['round','index','end_utc','block_hash','parent_hash','signed_hash','winner','participant_count','vrf_output','public_key','bag_id'],...rows.map(({r,b})=>{const m=b.members?.find(m=>m.wallet===b.winnerRaw);return [r.id,b.index+1,new Date(r.end*1000).toISOString(),b.hash,b.parent,b.signed,b.winnerRaw,b.participants,m?.output,m?.pk,b.bag]})].map(r=>r.map(csv).join(',')).join('\r\n');
  const a=document.createElement('a'),u=URL.createObjectURL(new Blob([content],{type:format==='json'?'application/json':'text/csv;charset=utf-8'}));a.href=u;a.download='glc-testnet-blocks.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
 }
 async function copy(value:string){try{await navigator.clipboard.writeText(value);setCopied(value)}catch{setCopied('');setError(tr('Копирование недоступно','Copy unavailable'))}}
 const field=(label:string,value:string)=> <div className="glc-proof-field"><small>{label}</small><code>{value||'—'}</code></div>;
 function tile(r:Round,b:Block){
  const id=r.id+'/'+(b.index+1),expanded=open.has(id),members=b.members||[],winner=members.find(m=>m.wallet===b.winnerRaw);
  return <article className="glc-block" key={id}>
   <button className="glc-block-title" aria-expanded={expanded} onClick={()=>toggle(setOpen,id)}><Layers size={22}/><span><strong>{tr('Блок','Block')} #{id}</strong><small>{date(r.end)} MSK</small></span><ChevronDown size={20} className={expanded?'glc-turn':''}/></button>
   <div className="glc-block-metrics"><div className="glc-hash-metric"><small>VRF</small><button aria-label={tr('Копировать VRF','Copy VRF')} disabled={!winner} onClick={()=>void copy(winner!.output)}><Copy size={15}/></button><code>{compact(winner?.output||'')}</code></div><div><small>{tr('Победитель','Winner')}</small><strong>1</strong></div><div><small>{tr('Участники','Members')}</small><strong>{b.participants}</strong></div></div>
   {expanded&&<div className="glc-block-details stack">
    {field(tr('Полный VRF output','Full VRF output'),winner?.output||'')}{field(tr('Публичный VRF-ключ','VRF public key'),winner?.pk||'')}
    <div className="glc-proof-field"><small>{tr('Кошелёк победителя','Winner wallet')}</small><a href={viewer(b.winner)} target="_blank" rel="noreferrer">{b.winner} ↗</a></div>
    {field(tr('Хэш опубликованного блока','Published block hash'),b.hash)}{field(tr('Хэш подписанного манифеста','Signed manifest hash'),b.signed)}{field(tr('Предыдущий хэш','Parent hash'),b.parent)}
    <div className="glc-proof-field"><small>TON Storage BagID</small><code>{b.bag||tr('Не закреплён','Not linked')}</code></div>
    <a href={viewer(r.address)} target="_blank" rel="noreferrer">{tr('Контракт раунда','Round contract')} ↗</a>
    <Stage25Merkle key={data?.vault+'/'+b.hash} round={r.id} index={b.index} hash={b.hash} vault={data?.vault||''} en={en} count={b.participants} copy={copy} owner={owner}/>
    <h3>{tr('Результаты блока','Block results')}</h3>
    <div className="glc-result"><span><strong>{tr('Валидатор-победитель','Winning validator')}</strong><a href={viewer(b.winner)} target="_blank" rel="noreferrer">{compact(b.winner)}</a>{winner&&<small>Luck Level: {(winner.luckMilli/1000).toFixed(3)}</small>}</span><b>+10 GLC</b></div>
    <button className="secondary" onClick={()=>toggle(setPeople,id)}><Users size={18}/>{people.has(id)?tr('Скрыть участников','Hide members'):tr('Открыть всех участников','Show all members')} ({b.participants})</button>
    {people.has(id)&&<div className="glc-participants">{members.length===0?<p>{tr('Данные участников недоступны','Member data unavailable')}</p>:members.map(m=><div className="glc-result" key={m.wallet}><span><strong>{m.wallet===b.winnerRaw?tr('Победитель','Winner'):tr('Участник','Member')}</strong><a href={viewer(m.wallet)} target="_blank" rel="noreferrer">{compact(m.wallet)}</a><small>Luck Level: {(m.luckMilli/1000).toFixed(3)}</small></span><b>{m.wallet===b.winnerRaw?'+10':'0'} GLC</b></div>)}</div>}
    <small>{tr('Начисления по результату раунда, не переводы Jetton.','Round rewards, not Jetton transfers.')}</small>
   </div>}
  </article>
 }
 return <div className="glc-blocks-page stack">
  <section className="card stack glc-block-hero"><h1>{tr('Валидация блоков','Block validation')}</h1><p className="muted">{tr('История TON Testnet, VRF и информация о валидаторах.','TON Testnet history, VRF and validator information.')}</p></section>
  <section className="card stack"><div className="glc-filter-grid"><label><Search size={16}/>{tr('Блок или хэш','Block or hash')}<input value={query} onChange={e=>setQuery(e.target.value)} placeholder={tr('Поиск','Search')}/></label><label>{tr('Валидатор','Validator')}<input value={validator} onChange={e=>setValidator(e.target.value)} placeholder={tr('Кошелёк / ключ','Wallet / key')}/></label><label>{tr('Раунд','Round')}<input value={round} onChange={e=>setRound(e.target.value)} inputMode="numeric" placeholder="ID"/></label></div>
  {owner&&<button className="secondary" onClick={()=>setValidator(v=>v===owner?'':owner)}>{validator===owner?tr('Все участники','All members'):tr('Мои блоки','My blocks')}</button>}
  <div className="glc-export-grid"><button className="secondary" onClick={()=>setGrouped(v=>!v)}>{grouped?tr('Разгруппировать','Ungroup'):tr('Группировать','Group')}</button><button className="secondary" onClick={()=>exportRows('json')} disabled={!data}><Download size={16}/> JSON</button><button className="secondary" onClick={()=>exportRows('csv')} disabled={!data}><Download size={16}/> CSV</button><button className="secondary" onClick={()=>void load()} disabled={busy}><RefreshCw size={16}/>{tr('Обновить','Refresh')}</button></div>
  {error&&<p role="alert">{localizeMessage(language,error)}</p>}{busy&&<p>{data?tr('Обновляем историю…','Updating history…'):tr('Загрузка…','Loading…')}</p>}{data?.stale&&<small>{tr('Показана сохранённая история, обновление в фоне.','Cached history, updating in background.')}</small>}{data?.snapshotAt&&<small>{tr('Последнее чтение: ','Last read: ')}{new Date(data.snapshotAt).toLocaleTimeString(en?'en-GB':'ru-RU')}</small>}{copied&&<small role="status">{tr('Скопировано','Copied')}</small>}
  <small>{tr('Поиск и экспорт по загруженным раундам','Search and export loaded rounds')}</small>
  {grouped?groups.map(r=><div className="glc-round-group stack" key={r.id}><h3>{tr('Раунд','Round')} {r.id} <small>({r.blocks.length})</small></h3>{refundInfo(r)}{r.blocks.length?r.blocks.map(b=>tile(r,b)):<p className="muted">{tr('Нет опубликованных блоков','No published blocks')}</p>}</div>):rows.map(({r,b})=>tile(r,b))}
  {!!data&&!rows.length&&<p className="muted">{tr('Нет блоков по фильтру','No matching blocks')}</p>}
  {data?.next&&<button disabled={busy} onClick={()=>void load(data.next!)}>{tr('Загрузить ещё','Load more')}</button>}
  </section>
  <section className="card stack"><h2>{tr('Статистика загруженной истории','Loaded history statistics')}</h2><div className="glc-admin-metrics"><div><small>{tr('Раунды','Rounds')}</small><strong>{data?.rounds.length??'—'}</strong></div><div><small>{tr('Блоки','Blocks')}</small><strong>{data?data.rounds.reduce((n,r)=>n+r.blocks.length,0):'—'}</strong></div></div></section>
 </div>
}
