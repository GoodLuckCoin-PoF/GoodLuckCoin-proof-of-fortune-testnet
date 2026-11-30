// Read-only archival receipt lookup. It never sends TXs or creates a fictitious transfer.
import {readFile} from 'node:fs/promises';
import {Address} from '@ton/core';
import {verifyPof} from '../server/stage28-pof.mjs';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {parseTx,executed} from '../server/stage25-tx-receipt.mjs';
const [file,expected,pagesArg='64']=process.argv.slice(2);
const pages=Number(pagesArg);
if(!file||!expected||!Number.isInteger(pages)||pages<1||pages>256)throw Error('Usage: resolve-stage28-admissions.mjs FILE TRUSTED_BLOCK_HASH [pages 1..256]');
const archive=JSON.parse(await readFile(file,'utf8'));verifyPof(archive,expected);
const registry=Address.parse(archive.registry),vault=Address.parse(process.env.GLC_STAGE2_VAULT),rpc=createStage2Rpc();
const wanted=new Map(archive.body.participants.map(p=>[p.deposit_ref.registration_lt,p]));
const result=[];let cursor;
for(let page=0;page<pages&&wanted.size;page++){
 const rows=await rpc.transactions(registry,{limit:16,...cursor});
 for(const row of rows){
  const tx=parseTx(row),p=wanted.get(String(tx.lt));if(!p)continue;
  const m=tx.inMessage;
  if(!executed(tx)||m?.info.type!=='internal'||!m.info.dest.equals(registry)||!m.info.src.equals(vault)||m.info.bounced)throw Error('Admission receipt mismatch');
  const s=m.body.beginParse();
  if(s.loadUint(32)!==21||String(s.loadUintBig(64))!==p.admission_query||s.loadUint(32)!==archive.round||s.loadBuffer(32).toString('hex')!==p.address.slice(2)||s.loadBuffer(32).toString('hex')!==p.pubkey||s.loadUint(16)!==p.luck_level_milli)throw Error('Admission grant mismatch');
  const f=s.loadRef().beginParse();s.endParse();
  if(String(f.loadUintBig(120))!==p.stake_at_admission||String(f.loadUintBig(120))!==p.protocol_fee||String(f.loadUintBig(120))!==p.minimum_stake||f.loadUint(32)!==archive.header.round_id)throw Error('Admission economics mismatch');
  f.endParse();result.push({address:p.address,registry:archive.registry,vault:vault.toRawString(),query_id:p.admission_query,lt:String(tx.lt),tx_hash:tx.raw.hash().toString('hex')});wanted.delete(String(tx.lt));
 }
 if(rows.length<16)break;
 const tail=rows.at(-1).transaction_id;
 if(!tail||String(tail.lt)===cursor?.lt)break;
 cursor={lt:String(tail.lt),hash:tail.hash};
}
console.log(JSON.stringify({block:expected,receipts:result,unresolved:[...wanted.values()].map(p=>({address:p.address,lt:p.deposit_ref.registration_lt}))},null,2));
if(wanted.size)process.exitCode=2;
