import {readFile} from 'node:fs/promises';
const s=JSON.parse(await readFile('/var/lib/glc-stage25-keeper/control/status.json','utf8'));
if(s.network!=='testnet'||(process.env.GLC_STAGE2_VAULT&&s.vault!==process.env.GLC_STAGE2_VAULT))throw Error('Testnet only');
const age=Math.floor((Date.now()-Date.parse(s.updatedAt))/1000);
const issues=[];
if(!Number.isFinite(age)||age<0||age>180)issues.push('STATUS_STALE');
if(s.balanceNano===null||BigInt(s.balanceNano)<1000000000n)issues.push('LOW_BALANCE_UNDER_1_TON');
if(['reconciliation-required','daily-budget','low-balance','rpc-wait','failed-confirmed'].includes(s.mode))issues.push(s.mode);
if(s.pending&&Date.now()/1000>s.pending.expiration+30)issues.push('UNRESOLVED_MESSAGE');
if(s.chain?.authorized>s.chain?.finalized&&Date.now()/1000>s.chain.authorized*1200+900+300)issues.push('ROUND_FINALIZATION_LATE');
try{
 const m=JSON.parse(await readFile('/var/lib/glc-stage25-keeper/maintenance/'+s.vault.slice(2)+'/status.json','utf8'));
 if(m.vault!==s.vault||!Number.isSafeInteger(m.at)||Date.now()-m.at>180000)issues.push('MAINTENANCE_STALE');
 if(m.errors?.length)issues.push('MAINTENANCE_ERROR');
 if(!m.archiveEnabled)issues.push('STORAGE_NOT_CONFIGURED');
}catch{issues.push('MAINTENANCE_UNAVAILABLE');}
console.log(JSON.stringify({ageSeconds:age,issues,...s},null,2));
process.exitCode=issues.length?2:0;
