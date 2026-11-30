// Small fair priority queue. A running RPC is never preempted; the next
// request is chosen by priority, with a bound on consecutive priority jobs.
export function priorityQueue({burst=4,limit=64}={}){
 let running=false,fast=0,seq=0;const jobs=[];
 function pump(){
  if(running||!jobs.length)return;
  const oldest=jobs.reduce((a,b)=>a.seq<b.seq?a:b);
  const highest=jobs.reduce((a,b)=>a.priority>=b.priority?a:b);
  const job=fast>=burst?oldest:highest;
  fast=job===oldest?0:fast+1;
  jobs.splice(jobs.indexOf(job),1);running=true;
  Promise.resolve().then(job.work).then(job.resolve,job.reject).finally(()=>{running=false;pump()});
 }
 return (work,priority=0)=>new Promise((resolve,reject)=>{if(jobs.length>=limit){reject(Error('RPC queue saturated'));return;}jobs.push({work,priority,seq:seq++,resolve,reject});pump()});
}
