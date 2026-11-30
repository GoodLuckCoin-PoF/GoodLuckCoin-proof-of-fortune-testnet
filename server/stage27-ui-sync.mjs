export function stateFreshness(data,now=Date.now()){
 const age=now-data.profileSnapshotAt;
 const profileFresh=Number.isFinite(age)&&age>=0&&age<=30000;
 const roundAge=now-data.roundSnapshotAt;
 const roundFresh=!!data.round&&data.round.id===data.chain?.authorized&&data.round.id>data.chain.finalized&&Number.isFinite(roundAge)&&roundAge>=0&&roundAge<=30000;
 const attemptAge=now-data.attemptSnapshotAt;
 const attemptFresh=roundFresh&&!!data.attempt&&Number.isFinite(attemptAge)&&attemptAge>=0&&attemptAge<=30000;
 return {profileFresh,roundFresh,attemptFresh,stale:!profileFresh||!!data.incomplete||!!data.round&&!roundFresh};
}
// Never turn an existing round into a launch screen merely because a read is partial.
// Retained fields retain their original timestamps; they are not newly confirmed.
export function preserveRound(previous,next){
 if(!next.incomplete||!previous||previous.owner!==next.owner||previous.vault!==next.vault||
    !previous.round||previous.round.id!==next.chain?.authorized||next.chain.finalized>=previous.round.id)return next;
 return {...next,round:previous.round,fees:previous.fees,member:previous.member,attempt:previous.attempt,group:previous.group,roundSnapshotAt:previous.roundSnapshotAt,attemptSnapshotAt:previous.attemptSnapshotAt};
}
// A disconnected client can retry the exact receipt without repeating history reads.
export function receiptCache({clock=Date.now,ttl=300000,limit=128,maxQueued=8}={}){
 const cache=new Map(),pending=new Map();let tail=Promise.resolve();
 return async(key,read)=>{
  const c=cache.get(key);
  if(c&&clock()-c.at<ttl)return c.data;
  if(pending.has(key))return pending.get(key);
  if(pending.size>=maxQueued)return null;
  const job=tail.then(read).then(data=>{
   if(data.status==='confirmed'||data.status==='failed'){
    if(cache.size>=limit)cache.delete(cache.keys().next().value);
    cache.set(key,{at:clock(),data});
   }
   return data;
  }).finally(()=>pending.delete(key));
  pending.set(key,job);tail=job.catch(()=>{});
  return job;
 };
}
