import {Address,contractAddress} from '@ton/core';
import {readFileSync} from 'node:fs';
import {keyPairFromSeed} from '@ton/crypto';
import {createStage2Rpc} from '../server/stage2-rpc.mjs';
import {ledgerSnapshot} from '../server/stage2-admin-ledger.mjs';
import {vaultInit} from '../src/stage2-sdk.mjs';
import {vaultOperator} from '../server/stage26-recovery.mjs';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const art=JSON.parse(readFileSync('public/stage2-contracts.json')),rpc=createStage2Rpc();
const v=Address.parse(process.env.GLC_STAGE2_VAULT),admin=Address.parse(process.env.GLC_STAGE2_ADMIN),master=Address.parse(process.env.GLC_STAGE2_MASTER);
if(!v.equals(contractAddress(0,vaultInit(art,admin,master))))throw Error('Unexpected canonical Vault');
const a=await rpc.account(v);
if(a.state==='uninitialized'){console.log(JSON.stringify({vault:v.toRawString(),deployed:false,ready:false}));process.exit(process.argv.includes('--require-ready')?1:0);}
if(a.state!=='active'||a.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Code mismatch');
const p=a.data.beginParse().loadRef().beginParse();
if(!admin.equals(p.loadAddress())||!master.equals(p.loadAddress()))throw Error('Admin/master mismatch');
const bound=p.loadMaybeAddress(),paused=p.loadBit(),fee=String(p.loadUintBig(64));
const s=ledgerSnapshot(a.data).summary;
let binding=false,jettonBalance=0n;
if(bound){
 const expected=(await rpc.get(master,'get_wallet_address',[v])).readAddress();
 if(!expected.equals(bound))throw Error('Binding mismatch');
 const js=await rpc.account(bound);
 if(js.state==='active'){
  const md=await rpc.get(master,'get_jetton_data');md.readBigNumber();md.readBigNumber();md.readCell();md.readCell();
  if(!js.code.equals(md.readCell()))throw Error('Jetton code mismatch');
  const data=await rpc.get(bound,'get_wallet_data');jettonBalance=data.readBigNumber();
  if(!data.readAddress().equals(v)||!data.readAddress().equals(master))throw Error('Jetton owner/master mismatch');
  binding=true;
 }
}
const {genesis,current}=vaultOperator(a.data);
const local=keyPairFromSeed(Buffer.from(readFileSync(process.env.GLC_STAGE26_OPERATOR_SEED_FILE,'utf8').trim(),'hex')).publicKey.toString('hex');
const ready=binding&&!paused&&genesis===art.operatorPublicKey&&current===local&&BigInt(s.reserve)>=10000000000000n&&jettonBalance>=BigInt(s.reserve)+BigInt(s.stake)+BigInt(s.earned)+BigInt(s.fees)&&s.pending===0;
console.log(JSON.stringify({vault:v.toRawString(),deployed:true,codeHash:art.vault.codeHash,binding,jettonBalance:String(jettonBalance),paused,fee,operator:current,operatorMatches:current===local,...s,ready},null,2));
if(process.argv.includes('--require-ready')&&!ready)process.exitCode=1;
