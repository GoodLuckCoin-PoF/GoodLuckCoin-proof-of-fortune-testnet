// Read-only: prove actual inbound delivery of each outgoing refund message.
// Optional explicit limit prevents long unbounded scans of active wallets.
import {Address,Cell,Dictionary,loadMessage} from '@ton/core';
import {readFileSync} from 'node:fs';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {vaultRounds,readCheckedRound} from '../server/stage2-history.mjs';
import {parsePool} from '../server/stage26-recovery.mjs';
import {parseTx,executed,findTx} from '../server/stage25-tx-receipt.mjs';
import {isRefundBatch} from '../server/stage27-refund-audit.mjs';
import {keyAddr,dict256} from '../src/stage2-sdk.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
if(!/^\d{1,10}$/.test(process.argv[2]||''))throw Error('Usage: audit-stage27-refunds.mjs ROUND');
const id=Number(process.argv[2]),rpc=createStage2Rpc(),vault=Address.parse(process.env.GLC_STAGE2_VAULT),art=JSON.parse(readFileSync('public/stage2-contracts.json'));
const a=await rpc.account(vault);
if(a.state!=='active'||a.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Unexpected Vault');
const {records,finalized}=vaultRounds(a.data),rec=records.get(id);
if(!rec)throw Error('Not a canonical round');
const registry=keyAddr(rec.beginParse().loadUintBig(256)),{round}=await readCheckedRound(rpc,art,registry);
if(round.id!==id)throw Error('Round mismatch');
const p=parsePool(round.gasPool),owners=new Set([...dict256(round.members).keys()].map(x=>keyAddr(x).toRawString()));
let cursor={},sent=0n,delivered=0n;const transfers=[],hashes=new Set();
for(let page=0;page<16;page++){
 const rows=await rpc.transactions(registry,{...cursor,limit:16});
 for(const row of rows){
  const tx=parseTx(row);if(tx.address!==BigInt('0x'+registry.hash.toString('hex')))throw Error('Wrong history account');if(!executed(tx))continue;
  if(!isRefundBatch(tx.inMessage))continue;
  const c=tx.raw.refs[0].beginParse();if(c.loadBit())c.loadRef();
  for(const raw of c.loadDict(Dictionary.Keys.Uint(15),Dictionary.Values.Cell()).values()){
   const m=loadMessage(raw.beginParse());
   if(m.info.type!=='internal'||m.info.bounced||!owners.has(m.info.dest.toRawString())||!m.info.src.equals(registry))continue;
   const hash=raw.hash().toString('hex');if(hashes.has(hash))continue;hashes.add(hash);
   const n=m.info.value.coins;sent+=n;
   let status='unverified',credited=0n;
   try{
    const match=await findTx(rpc,m.info.dest,t=>{
     const x=t.raw.refs[0].beginParse();return x.loadBit()&&x.loadRef().hash().toString('hex')===hash;
    },{pages:8,limit:16});
    if(match){const message=match.tx.inMessage;if(message?.info.type==='internal'&&!message.info.bounced&&message.info.src.equals(registry)&&message.info.value.coins===n){
     const credit=match.tx.description.type==='generic'&&match.tx.description.creditPhase?.credit.coins;
     // Non-bounceable inbound TON can credit even if wallet compute is skipped.
     if(credit!==undefined&&credit!==false&&credit>0n){status='credited';credited=credit;delivered+=credit;}else status='inbound-found-credit-unverified';
    }}
   }catch{status='rpc-unverified';}
   transfers.push({owner:m.info.dest.toRawString(),nanoTON:String(n),messageHash:hash,creditedNanoTON:String(credited),status});
  }
 }
 if(rows.length<16)break;const end=rows.at(-1).transaction_id,next={lt:String(end.lt),hash:end.hash};if(next.lt===cursor.lt)break;cursor=next;
 if(sent===p.refund-p.due&&sent>0n)break;
}
console.log(JSON.stringify({round:id,finalized:id<=finalized,poolState:p.state,plannedNanoTON:String(p.refund),dueNanoTON:String(p.due),outboundExpectedNanoTON:String(p.refund-p.due),outboundFoundNanoTON:String(sent),inboundCreditedNanoTON:String(delivered),historyCoverage:sent===p.refund-p.due?'matches-pool-accounting':'incomplete',transfers},null,2));
