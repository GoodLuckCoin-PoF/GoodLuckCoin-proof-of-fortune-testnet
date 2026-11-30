import {useEffect,useState} from 'react';
type Ops={vault:string;keeper:null|{updatedAt:string;operatorFunded?:boolean;detail?:string;mode:string;balanceNano:string|null;dailyGrossNano:string;dailyCapNano:string};maintenance:null|{at:number;pendingPayouts?:number;archiveEnabled?:boolean;errorCount:number}};
const ton=(s?:string|null)=>s&&/^\d+$/.test(s)?(Number(BigInt(s))/1e9).toFixed(3)+' TON':'—';
export function Stage25Ops({vault,en,visible}:{vault:string;en:boolean;visible:boolean}){
 const [d,setD]=useState<Ops|null>(null),[failed,setFailed]=useState(false),[now,setNow]=useState(Date.now());
 useEffect(()=>{if(!visible)return;let stop=false,t:ReturnType<typeof setTimeout>;const load=async()=>{try{const r=await fetch('/api/stage2/operations',{cache:'no-store',signal:AbortSignal.timeout(10000)}),x=await r.json();if(!r.ok||x.vault!==vault)throw Error();if(!stop){setD(x);setFailed(false)}}catch{if(!stop)setFailed(true)}finally{if(!stop){setNow(Date.now());t=setTimeout(load,30000)}}};void load();return()=>{stop=true;clearTimeout(t)}},[vault,visible]);
 const k=d?.keeper,m=d?.maintenance,stale=!k||!Number.isFinite(Date.parse(k.updatedAt))||now-Date.parse(k.updatedAt)>180000;
 return <section className="card stack"><h2>{en?'Keeper / operations':'Keeper / автоматизация'}</h2>
 <p>{failed?(en?'Status unavailable; last known values shown.':'Статус недоступен; отображены последние данные.'):(stale?(en?'Keeper status missing or stale.':'Нет свежего статуса Keeper.'):(en?'Status: ':'Статус: ')+k!.mode)}</p>
 {k?.operatorFunded?<p>{en?'Participant-funded gas pool; no keeper wallet.':'Gas Pool участников; кошелёк Keeper не используется.'} {k.detail}</p>:<div className="glc-admin-metrics"><div><small>{en?'Balance':'Баланс'}</small><strong>{ton(k?.balanceNano)}</strong></div><div><small>{en?'Daily budget':'Дневной лимит'}</small><strong>{ton(k?.dailyGrossNano)} / {ton(k?.dailyCapNano)}</strong></div></div>}
 {k?.balanceNano&&BigInt(k.balanceNano)<1000000000n&&<p role="alert">{en?'Top up dedicated Testnet Keeper.':'Пополните Testnet Keeper: осталось менее 1 TON.'}</p>}
 <p>{en?'Pending payouts: ':'Ожидают сверки: '}{m?.pendingPayouts??'—'}</p>
 <p>TON Storage: {m?.archiveEnabled?(en?'enabled':'включён'):(en?'not configured':'не настроен')}</p>{m&&now-m.at>180000&&<p role="alert">{en?'Maintenance status stale.':'Данные фоновой сверки устарели.'}</p>}
 {!!m?.errorCount&&<p role="alert">{en?'Maintenance errors: ':'Ошибки сверки: '}{m.errorCount}</p>}
 </section>;
}
