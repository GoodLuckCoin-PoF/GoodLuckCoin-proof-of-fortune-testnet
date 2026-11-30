import {compileFunc} from '@ton-community/func-js';
import {readFile,writeFile} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {Cell} from '@ton/core';
const names={attempt:'attempt-round.fc',round:'round-live.fc',vault:'round-vault.fc'};
const out={network:'testnet',version:2};
// Do not accidentally discard the committed operator key on a repeat build.
try{const old=JSON.parse(await readFile('public/stage2-contracts.json','utf8'));if(old.operatorPublicKey)out.operatorPublicKey=old.operatorPublicKey;}catch(e){if(e.code!=='ENOENT')throw e;}
for(const [key,name] of Object.entries(names)){const r=await compileFunc({targets:[name],sources:p=>readFileSync('contracts/'+p,'utf8')});if(r.status!=='ok')throw Error(r.message);out[key]={codeBoc:r.codeBoc,codeHash:Cell.fromBase64(r.codeBoc).hash().toString('hex')};console.log(key,out[key].codeHash);}
await writeFile('public/stage2-contracts.json',JSON.stringify(out,null,2)+'\n');
