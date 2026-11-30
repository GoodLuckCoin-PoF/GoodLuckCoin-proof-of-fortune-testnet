import {randomBytes} from 'node:crypto';
import {keyPairFromSeed} from '@ton/crypto';
import {readFile,writeFile,stat} from 'node:fs/promises';
import {Address,contractAddress} from '@ton/core';
import {vaultInit} from '../src/stage2-sdk.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const path=process.env.GLC_STAGE26_OPERATOR_SEED_FILE;if(!path)throw Error('Set seed file path');
try{await writeFile(path,randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600});}catch(e){if(e.code!=='EEXIST')throw e;}
if((await stat(path)).mode&0o077)throw Error('Seed must be private');
const seed=Buffer.from((await readFile(path,'utf8')).trim(),'hex');if(seed.length!==32)throw Error('Invalid seed');
const keys=keyPairFromSeed(seed);seed.fill(0);
const art=JSON.parse(await readFile('public/stage2-contracts.json','utf8'));art.operatorPublicKey=keys.publicKey.toString('hex');
await writeFile('public/stage2-contracts.json',JSON.stringify(art,null,2)+'\n');
const vault=contractAddress(0,vaultInit(art,Address.parse(process.env.GLC_STAGE2_ADMIN),Address.parse(process.env.GLC_STAGE2_MASTER)));
console.log(JSON.stringify({network:'testnet',operator:art.operatorPublicKey,vault:vault.toRawString()},null,2));
