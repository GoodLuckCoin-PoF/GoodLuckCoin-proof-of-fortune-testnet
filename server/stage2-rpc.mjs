import {Address,Cell,TupleReader,beginCell} from '@ton/core';
import {spawn} from 'node:child_process';
import {AsyncLocalStorage} from 'node:async_hooks';
import {readEndpoint,resilientTransport,accountGuard} from './stage27-rpc-resilience.mjs';
import {priorityQueue} from './stage27-rpc-priority.mjs';
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function rpcLock(wait=90){
 const path=process.env.GLC_RPC_LOCK_PATH;
 if(!path)return null;
 return new Promise((resolve,reject)=>{
  const child=spawn('/usr/bin/flock',['-x','-w',String(wait),path,'/bin/sh','-c','printf ready; cat >/dev/null'],{stdio:['pipe','pipe','ignore']});
  child.stdin.on('error',()=>{});
  child.once('error',reject);
  child.once('exit',()=>reject(Error('RPC shared lock unavailable')));
  child.stdout.once('data',()=>resolve(()=>child.stdin.end()));
 });
}
const ENDPOINT='https://testnet.toncenter.com/api/v2/jsonRPC';
const MAX_BYTES=2*1024*1024;
const methodArity={get_gas_pool:0,get_gas_operator:0,get_launch_pending:1,get_pool_contribution:0,keeper_key:0,get_chain:0,get_funds:0,get_round_record:1,get_round_fees:1,get_expected_round:1,get_season:1,get_round_outcomes:1,get_pending:0,get_profile:1,get_intent:1,get_round:0,get_election:0,get_group:1,get_block_authorization:1,get_withdrawal_limit:1,get_next_round_number:0,get_member:1,get_attempt:0,get_jetton_data:0,get_wallet_address:1,get_wallet_data:0,seqno:0};
const boc=v=>{if(typeof v!=='string'||v.length>MAX_BYTES||!/^[A-Za-z0-9+/]+={0,2}$/.test(v))throw Error('Bad BOC');const cs=Cell.fromBoc(Buffer.from(v,'base64'));if(cs.length!==1)throw Error('Expected one root');return cs[0]};
export function rpcItem(item){
 if(!Array.isArray(item)||item.length!==2)throw Error('Malformed RPC item');
 const [kind,v]=item;
 if(kind==='num'){
  if(typeof v!=='string'||v.length>81||!(/^-?(0x[0-9a-fA-F]+|[0-9]+)$/.test(v)))throw Error('Malformed RPC number');
  const n=v.startsWith('-')?-BigInt(v.slice(1)):BigInt(v);if(n<-(1n<<256n)||n>=(1n<<256n))throw Error('RPC integer range');return {type:'int',value:n};
 }
 if(kind==='cell'||kind==='slice'||kind==='builder')return {type:kind,cell:boc(v?.bytes??v)};
 if(kind==='null')return {type:'null'};
 throw Error('Unexpected RPC stack item: '+JSON.stringify(item).slice(0,200));
}
const toArg=x=>typeof x==='bigint'||typeof x==='number'?['num',String(x)]:['tvm.Slice',beginCell().storeAddress(Address.parse(x.toString())).endCell().toBoc().toString('base64')];
export function createStage2Rpc({fetcher=fetch,apiKey=process.env.TONCENTER_TESTNET_API_KEY,interactive=false}={}){
 const primary={url:ENDPOINT,key:apiKey};
 const backup=readEndpoint(process.env.GLC_TESTNET_BACKUP_RPC_URL,process.env.GLC_TESTNET_BACKUP_RPC_KEY);
 if(backup?.url===primary.url)throw Error('Backup Testnet RPC must be independent');
 const transport=resilientTransport(primary,backup),guard=accountGuard();
 const enqueue=priorityQueue({limit:64}),priority=new AsyncLocalStorage(),last=new Map();
 async function call(method,params){
  const work=()=>transport(method,async endpoint=>{
   const release=await rpcLock(interactive?12:30);
   try{
    const delay=Math.max(0,(last.get(endpoint.url)||0)+(endpoint.key?400:1300)-Date.now());if(delay)await sleep(delay);
    last.set(endpoint.url,Date.now());
    let res;
    try{res=await fetcher(endpoint.url,{method:'POST',headers:{'Content-Type':'application/json',...(endpoint.key?{'X-API-Key':endpoint.key}:{})},body:JSON.stringify({id:'1',jsonrpc:'2.0',method,params}),signal:AbortSignal.timeout(interactive?10000:15000),redirect:'error'});}
    catch{throw Object.assign(Error('Testnet RPC transport unavailable'),{retryable:true});}
    if(!res.ok||!res.body){await res.body?.cancel();throw Object.assign(Error('Testnet RPC HTTP '+res.status),{retryable:res.status===429||res.status>=500});}
    let total=0;const chunks=[];for await(const b of res.body){total+=b.length;if(total>MAX_BYTES)throw Error('Testnet RPC response too large');chunks.push(b);}
    const parsed=JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if(parsed?.ok!==true){const status=Number(parsed?.code??parsed?.error?.code);throw Object.assign(Error('Testnet RPC rejected request'),{retryable:status===429||status>=500&&status<600});}
    return parsed.result;
   }finally{if(release){await sleep(1600);release();}}
  });
  return enqueue(work,priority.getStore()??0);
 }
 return {
  withPriority(level,fn){return priority.run(level,fn);},
  async account(address){const r=await call('getAddressInformation',{address:address.toString()});if(!['active','uninitialized','frozen'].includes(r?.state))throw Error('Invalid account state');return guard(address.toRawString(),{state:r.state,code:r.state==='active'?boc(r.code):null,data:r.state==='active'?boc(r.data):null,balance:BigInt(r.balance||'0'),lastTx:r.last_transaction_id||null});},
  async get(address,method,args=[],expectedCode){
   if(!Object.hasOwn(methodArity,method)||args.length!==methodArity[method])throw Error('Method not allowed');
   if(expectedCode){const s=await this.account(address);if(s.state!=='active'||s.code.hash().toString('hex')!==expectedCode)throw Error('Unexpected deployed code');}
   const r=await call('runGetMethod',{address:address.toString(),method,stack:args.map(toArg)});
   if(r?.exit_code!==0||!Array.isArray(r.stack)||r.stack.length>32)throw Error('Get method rejected: '+method);
   try{return new TupleReader(r.stack.map((item,i)=>{
    const optional={get_round:[8,9],get_election:[6],get_group:[7,8],get_round_outcomes:[0],get_pending:[0]}[method];
    if(optional?.includes(i)&&Array.isArray(item)&&item.length===2&&item[0]==='list'&&item[1]?.['@type']==='tvm.list'&&Array.isArray(item[1].elements)&&item[1].elements.length===0)return {type:'null'};
    return rpcItem(item);
}));}catch(e){throw Error(method+': '+e.message);}
  },
  async transactions(address,{limit=8,lt,hash}={}){
   if(!Number.isSafeInteger(limit)||limit<1||limit>16)throw Error('Invalid transaction limit');
   if((lt===undefined)!==(hash===undefined)||lt!==undefined&&(!/^\d{1,20}$/.test(lt)||!(/^[A-Za-z0-9+/]{43}=$/.test(hash)||/^[a-f0-9]{64}$/i.test(hash))))throw Error('Invalid transaction cursor');
   const r=await call('getTransactions',{address:address.toString(),limit,archival:true,...(lt!==undefined?{lt,hash}:{})});
   if(!Array.isArray(r)||r.length>limit)throw Error('Bad transaction list');return r;
  },
  async head(){const r=await call('getMasterchainInfo',{});if(!Number.isInteger(r?.last?.seqno))throw Error('Bad masterchain head');return r.last.seqno;},
  async sendBoc(boc){if(!Buffer.isBuffer(boc)||boc.length>65536)throw Error('Bad transaction');return call('sendBoc',{boc:boc.toString('base64')});}
 };
}
