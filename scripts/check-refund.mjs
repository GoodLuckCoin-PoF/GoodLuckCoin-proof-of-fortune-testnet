// Read-only canonical Testnet diagnostics, never sends messages.
import {Address} from '@ton/core';
import {readFileSync} from 'node:fs';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {vaultRounds,readCheckedRound} from '../server/stage2-history.mjs';
import {parsePool} from '../server/stage26-recovery.mjs';
import {readStoredGroup} from '../server/stage2-keeper.mjs';
import {dict16,hex,keyAddr} from '../src/stage2-sdk.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const rpc=createStage2Rpc(),art=JSON.parse(readFileSync('public/stage2-contracts.json')),vault=Address.parse(process.env.GLC_STAGE2_VAULT),account=await rpc.account(vault);
if(account.state!=='active'||account.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Unexpected Vault');
const {records,finalized}=vaultRounds(account.data),requested=process.argv[2];
if(requested&&!/^\d{1,10}$/.test(requested))throw Error('Invalid round');
const ids=requested?[Number(requested)]:[...records.keys()].sort((a,b)=>b-a).slice(0,3);
const results=[];
for(const id of ids){const c=records.get(id);if(!c)throw Error('Round is not canonical');const addr=keyAddr(c.beginParse().loadUintBig(256));const {round,election,balance}=await readCheckedRound(rpc,art,addr);if(round.id!==id)throw Error('Round mismatch');const p=parsePool(round.gasPool);const blocks=[...dict16(election.groupsCell)].map(([i,r])=>{const g=readStoredGroup(r,election.epoch,election.timeout);return {index:i,status:g.status,published:g.published?hex(g.published):null,bagId:g.bag?hex(g.bag):null};});results.push({round:id,registry:addr.toRawString(),finalized:id<=finalized,participants:round.count,state:p.state,contributionsNanoTON:String(p.total),balanceNanoTON:String(balance),plannedRefundNanoTON:String(p.refund),sentNanoTON:String(p.refund-p.due),dueNanoTON:String(p.due),blocks});}
console.log(JSON.stringify({network:'testnet',vault:vault.toRawString(),rounds:results},null,2));
