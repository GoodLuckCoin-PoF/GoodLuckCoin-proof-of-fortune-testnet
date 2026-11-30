import {Address,Cell} from '@ton/core';
import {readFileSync} from 'node:fs';
import {parseTx} from '../server/stage25-tx-receipt.mjs';
import {readEndpoint} from '../server/stage27-rpc-resilience.mjs';
const art=JSON.parse(readFileSync('public/stage2-contracts.json'));
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const vault=Address.parse(process.env.GLC_STAGE2_VAULT),address=vault.toString();
const primary='https://testnet.toncenter.com/api/v2/jsonRPC';
async function call(endpoint,method,params,key){
 const res=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json',...(key?{'X-API-Key':key}:{})},body:JSON.stringify({id:'1',jsonrpc:'2.0',method,params}),signal:AbortSignal.timeout(10000),redirect:'error'});
 if(!res.ok)throw Error('HTTP '+res.status);
 const d=await res.json();if(d?.ok!==true)throw Error('RPC rejected '+method);return d.result;
}
async function probe(url,key){
 url=readEndpoint(url,key).url;if(url===primary)throw Error('Not independent');
 const head=await call(url,'getMasterchainInfo',{},key);if(!Number.isInteger(head?.last?.seqno))throw Error('Invalid head');
 const a=await call(url,'getAddressInformation',{address},key);
 if(a?.state!=='active'||Cell.fromBase64(a.code).hash().toString('hex')!==art.vault.codeHash||!a.last_transaction_id?.lt)throw Error('Vault code mismatch');
 Cell.fromBase64(a.data);
 const g=await call(url,'runGetMethod',{address,method:'get_chain',stack:[]},key);if(g?.exit_code!==0||!Array.isArray(g.stack))throw Error('Getter unsupported');
 const rows=await call(url,'getTransactions',{address,limit:1,archival:true},key);
 if(!Array.isArray(rows)||rows.length!==1||parseTx(rows[0]).address!==BigInt('0x'+vault.hash.toString('hex')))throw Error('History mismatch');
 return url;
}
const configured=process.env.GLC_TESTNET_BACKUP_RPC_URL;
const candidates=configured?[configured]:['https://ton.access.orbs.network/route/1/testnet/toncenter-api-v2/jsonRPC'];
let found=false;
for(const url of candidates){
 try{const result=await probe(url,configured?process.env.GLC_TESTNET_BACKUP_RPC_KEY:undefined);console.log(result);found=true;break;}
 catch(e){console.error('Backup probe failed:',e.message);}
}
if(!found&&!configured){
 try{
  const response=await fetch('https://ton.access.orbs.network/edge/mngr/nodes',{signal:AbortSignal.timeout(8000)});
  const nodes=await response.json();
  for(const n of (Array.isArray(nodes)?nodes:[]).filter(n=>n.Healthy==='1'||n.Healthy===true||n.Healthy===1).slice(0,6)){
   const id=n.NodeId;if(typeof id!=='string'||! /^[a-f0-9]{40}$/i.test(id))continue;
   try{console.log(await probe('https://ton.access.orbs.network/'+id+'/1/testnet/toncenter-api-v2/jsonRPC'));found=true;break;}catch(e){console.error('Independent node probe failed:',e.message);}
  }
 }catch(e){console.error('Discovery unavailable:',e.message);}
}
if(!found)process.exitCode=1;
