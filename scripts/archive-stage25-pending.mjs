import {Address} from '@ton/core';
import {readFile,mkdir,access} from 'node:fs/promises';
import {resolve} from 'node:path';
import {createHash} from 'node:crypto';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {vaultRounds,readCheckedRound} from '../server/stage2-history.mjs';
import {exportBlock,publishArchive,storageAdapter,verifyArchive} from '../server/stage2-archive.mjs';
import {dict16,keyAddr,op,tonConnectMessage,hex} from '../src/stage2-sdk.mjs';
import {readStoredGroup} from '../server/stage2-keeper.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const vault=Address.parse(process.env.GLC_STAGE2_VAULT),art=JSON.parse(await readFile('public/stage2-contracts.json')),rpc=createStage2Rpc();
const folder=resolve(process.env.GLC_ARCHIVE_DIR||'stage2-archives');
const storage=storageAdapter({endpoint:process.env.GLC_STORAGE_ENDPOINT,login:process.env.GLC_STORAGE_LOGIN,password:process.env.GLC_STORAGE_PASSWORD});
const v=await rpc.account(vault);
if(v.state!=='active'||v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Unexpected vault');
const list=vaultRounds(v.data),publish=process.argv.includes('--publish');
await mkdir(folder,{recursive:true});
let count=0;
// Process newest 12 finalized rounds per invocation; explicit --before lets operators backfill.
const beforeArg=process.argv.find(x=>x.startsWith('--before='));
const before=beforeArg?Number(beforeArg.split('=')[1]):Infinity;
if(beforeArg&&(!Number.isSafeInteger(before)||before<1))throw Error('Invalid cursor');
for(const round of [...list.records.keys()].filter(id=>id<=list.finalized&&id<before).sort((a,b)=>b-a).slice(0,12)){
 const address=keyAddr(list.records.get(round).beginParse().loadUintBig(256)),{round:r,election:e}=await readCheckedRound(rpc,art,address);
 if(r.id!==round)throw Error('Round mismatch');
 if(r.phase!==2)continue;
 for(const [index,c] of dict16(e.groupsCell)){
  const g=readStoredGroup(c,e.epoch,e.timeout);
  if(g.status!==2||g.published===0n||index>=e.next||g.bag!==0n)continue;
  const hash=hex(g.published);
  if(!publish){console.log(JSON.stringify({round,index,hash,status:'unlinked'}));continue;}
  if(count>=2){console.log('Bounded batch complete; run again');process.exit(0);}
  const receiptPath=resolve(folder,hash+'.json.receipt.json');
  let receipt;
  try{await access(receiptPath);receipt=JSON.parse(await readFile(receiptPath));if(receipt.published!==hash||receipt.round!==round||receipt.index!==index||!/^[a-f0-9]{64}$/.test(receipt.bagId))throw Error('Invalid saved archive receipt');const bytes=await readFile(resolve(folder,hash+'.json'));if(createHash('sha256').update(bytes).digest('hex')!==receipt.sha256)throw Error('Archive digest mismatch');verifyArchive(JSON.parse(bytes),hash);}
  catch(error){if(error.code!=='ENOENT')throw error;receipt=await publishArchive(await exportBlock(rpc,art,address,index),storage,folder);count++;}
  console.log(JSON.stringify({receipt,adminMessage:tonConnectMessage(vault,180000000n,op(19).storeUint(round,32).storeUint(index,16).storeBuffer(Buffer.from(receipt.bagId,'hex')).endCell())}));
 }
}
