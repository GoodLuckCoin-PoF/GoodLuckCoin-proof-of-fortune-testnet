import {PacketFields,JsonFallback,type Packet} from './Stage25Packets';
import {useEffect,useState} from 'react';
import {Copy,Download} from 'lucide-react';
type Data={schema:string;network:string;vault:string;published:string;round:number;index:number;participantCount:number;roots:{participants:string;outputs:string;proofs:string;seeds:string;pubkeys:string};commitment:string;archive:{proofs:Packet[];published:string;header:{round_id:number;slot_id:number;seed:string;seed_ref:{masterchain_seqno:number};body_hash:string;producer:string;producer_sig:string;prev_block_hash:string;total_deposit:string;reward:string;fees:string;burned:string;timestamp:number};body:{candidate_order:string[];winner_index:number}}};
export function Stage25Merkle({round,index,hash,vault,en,count,copy,owner}:{round:number;index:number;hash:string;vault:string;en:boolean;count:number;copy:(s:string)=>Promise<void>;owner?:string}){
 const [data,setData]=useState<Data|null>(null),[error,setError]=useState(false),[retry,setRetry]=useState(0);
 const tr=(ru:string,eng:string)=>en?eng:ru;
 const endpoint='/api/stage2/block-merkle?'+new URLSearchParams({round:String(round),index:String(index),hash,vault});
 const [selected,setSelected]=useState('');
 const current=data?.archive.proofs.find(p=>p.owner===selected);
 const mine=data?.archive.proofs.find(p=>p.owner===owner);
 useEffect(()=>{
  let active=true;setData(null);setError(false);
  const ctrl=new AbortController();
  fetch(endpoint,{signal:ctrl.signal,cache:'no-store'}).then(async r=>{
   if(!r.ok)throw Error('Unavailable');
   const d:Data=await r.json();
   if(d.schema!=='GLC-MERKLE-POF-V1'||d.network!=='testnet'||d.vault!==vault||d.round!==round||d.index!==index||d.published!==hash||d.participantCount!==count||d.commitment!=='signed-on-chain'||![d.roots?.participants,d.roots?.outputs,d.roots?.proofs,d.roots?.seeds,d.roots?.pubkeys].every(s=>/^[a-f0-9]{64}$/.test(s)))throw Error('Mismatch');
   if(!Array.isArray(d.archive?.proofs)||d.archive.proofs.length!==count||d.archive.published!==hash)throw Error('Archive mismatch');
   if(active){setData(d);setSelected(d.archive.proofs.find(p=>p.owner===owner)?.owner||d.archive.proofs[0]?.owner||'');}
  }).catch(()=>{if(active)setError(true)});
  return()=>{active=false;ctrl.abort()};
 },[round,index,hash,vault,count,retry,owner]);

 return <section className="stack"><h3>{tr('Корни Merkle','Merkle Roots')}</h3><small>{tr('Пять корней закреплены в смарт-контракте и подписанном манифесте блока.','Five roots committed on-chain in the signed manifest.')}</small>
 {error?<><small role="alert">{tr('Не удалось получить все доказательства.','Could not read all proofs.')}</small><button className="secondary" onClick={()=>setRetry(v=>v+1)}>{tr('Повторить','Retry')}</button></>:!data?<small role="status">{tr('Проверяем VRF-доказательства участников…','Checking member VRF proofs…')}</small>:<>
 {([[tr("Корень Merkle участников","Participants Merkle Root"),data.roots.participants],[tr("Корень Merkle VRF-результатов","VRF Outputs Merkle Root"),data.roots.outputs],[tr("Корень Merkle VRF-доказательств","VRF Proofs Merkle Root"),data.roots.proofs],[tr("Корень Merkle seed","Seeds Merkle Root"),data.roots.seeds],[tr("Корень Merkle публичных ключей","Public Keys Merkle Root"),data.roots.pubkeys]]).map(([label,value])=><div className="glc-proof-field" key={label}><small>{label}</small><code style={{overflowWrap:'anywhere'}}>{value}</code><button className="secondary" onClick={()=>void copy(value)}><Copy size={14}/>{tr('Копировать','Copy')}</button></div>)}
 <h3>PoF v1 · {tr('Проверка блока','Verify block')}</h3>
 <p>{tr('Номер раунда','Round number')}: {data.archive.header.round_id} · Slot ID: {data.archive.header.slot_id}</p>
 <p>Seed #{data.archive.header.seed_ref.masterchain_seqno}: <code style={{overflowWrap:'anywhere'}}>{data.archive.header.seed}</code></p>
 <p>{tr('Победитель','Winner')}: <code style={{overflowWrap:'anywhere'}}>{data.archive.header.producer}</code></p>
 <small>{tr('Кандидаты по порядку жеребьёвки (вес 1 + LuckLevel)','Weighted candidate order (weight 1 + LuckLevel)')}</small>
 {data.archive.body.candidate_order.map((w,i)=><small key={w} style={{overflowWrap:'anywhere'}}>{i+1}. {w}{i===data.archive.body.winner_index?' ✓':''}</small>)}
 <p>{tr('Подпись производителя','Producer signature')}: <code style={{overflowWrap:'anywhere'}}>{data.archive.header.producer_sig}</code></p>
 <p>{tr('Хэш тела: ','Body hash: ')}<code style={{overflowWrap:'anywhere'}}>{data.archive.header.body_hash}</code></p>
 <p>{tr('Предыдущий хэш: ','Previous hash: ')}<code style={{overflowWrap:'anywhere'}}>{data.archive.header.prev_block_hash}</code></p>
 <small>{tr('Залог на момент допуска / награда / комиссия / сожжено (nanoGLC)','Stake at admission / reward / fees / burned (nanoGLC)')}: {data.archive.header.total_deposit} / {data.archive.header.reward} / {data.archive.header.fees} / {data.archive.header.burned}</small>
 <small>TON Cell Hash · PoF v1 · {count} {tr('участников','members')}</small>
 <a className="button secondary" href={endpoint+'&download=archive'} download><Download size={16}/>{tr('Скачать архив доказательств (JSON)','Download proof archive (JSON)')}</a>
 <a className="button secondary" href={endpoint+'&download=merkle'} download><Download size={16}/>{tr('Скачать корни и доказательства (JSON)','Download roots and proofs (JSON)')}</a>
 <JsonFallback data={data.archive} en={en}/>
 <h3>{tr('VRF-пакеты участников','Member VRF packets')}</h3>
 {mine&&<button className="secondary" onClick={()=>setSelected(mine.owner)}>{tr('Мой VRF-пакет','My VRF packet')}</button>}
 <label>{tr('Участник','Member')}<select value={selected} onChange={e=>setSelected(e.target.value)}>{data.archive.proofs.map(p=><option value={p.owner} key={p.owner}>{p.owner.slice(0,9)+'…'+p.owner.slice(-8)}{p.owner===owner?tr(' (я)',' (me)'):''}</option>)}</select></label>
 {current&&<><PacketFields packet={current} en={en}/><a className="button secondary" href={endpoint+'&download=packet&owner='+encodeURIComponent(current.owner)} download>{tr('Скачать пакет участника (JSON)','Download member packet (JSON)')}</a><JsonFallback data={{schema:'GLC-VRF-BLOCK-PACKET-V1',network:'testnet',vault,round,index,published:hash,...current}} en={en}/></>}
 </>}</section>
}
