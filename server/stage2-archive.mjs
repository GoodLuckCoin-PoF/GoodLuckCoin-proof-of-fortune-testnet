import {Address,beginCell,Cell} from '@ton/core';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,realpath,stat} from 'node:fs/promises';
import path from 'node:path';
import {readAttempt,readGroup,readRound,readElection,dict16,dict256,hex,keyAddr,allocationSeed,manifestCell,publicationHash,attemptInit} from '../src/stage2-sdk.mjs';
import {contractAddress} from '@ton/core';
import {groupMembers,candidateOrder} from '../src/round-policy.mjs';
import {vrfVerify} from '../src/vrf.mjs';
const hexBytes=s=>Buffer.from(s,'hex');
const sha=b=>createHash('sha256').update(b).digest('hex');
const asBig=s=>BigInt('0x'+s);
const cell=c=>c?.toBoc({idx:false,crc32:true}).toString('base64')??null;
const fromCell=s=>s===null?null:Cell.fromBase64(s);
import {buildPof,verifyPof} from './stage28-pof.mjs';
import {readCheckedRound} from './stage2-history.mjs';
import {readStoredGroup} from './stage2-keeper.mjs';
export const verifyArchive=verifyPof;
export async function exportBlock(rpc,art,registry,index){
 const {round:r,election:e}=await readCheckedRound(rpc,art,registry);
 const record=dict16(e.groupsCell).get(index);if(!record)throw Error('Missing group');
 const g=readStoredGroup(record,e.epoch,e.timeout);
 if(r.phase!==2||g.status!==2||g.published===0n||index>=e.next)throw Error('Block not published');
 return buildPof({registry,r,e,g,index,art});
}
export function storageAdapter({endpoint='http://127.0.0.1:8192',login,password,fetcher=fetch}={}){
 const base=new URL(endpoint);if(base.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(base.hostname)||base.pathname!=='/'||base.username||base.password)throw Error('Storage endpoint must be local');
 if(Boolean(login)!==Boolean(password))throw Error('Set both storage credentials');
 async function req(p,body){
  const res=await fetcher(new URL('/api/v1/'+p,base),{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...(login?{Authorization:'Basic '+Buffer.from(login+':'+password).toString('base64')}:{})},...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(120000),redirect:'error'});
  if(!res.ok)throw Error('TON Storage HTTP '+res.status);const d=await res.json();if(d.error)throw Error('TON Storage error');return d;
 }
 async function verify(id){
  if(!/^[0-9a-f]{64}$/.test(id||''))throw Error('Invalid BagID');
  const details=await req('details?bag_id='+id);if(details.bag_id!==id||!details.completed||!details.seeding)throw Error('Bag not available for seeding');
  if((await req('verify',{bag_id:id,only_files_existence:false})).ok!==true)throw Error('Bag verification failed');
  return id;
 }
 return {verify,endpoint:base.origin,async downloadCheck(receipt,folder){
   const id=receipt.bagId;
   if(!/^[0-9a-f]{64}$/.test(id)||!(/^[a-f0-9]{64}$/.test(receipt.published)))throw Error('Invalid download receipt');
   const root=path.resolve(folder);await mkdir(root,{recursive:true,mode:0o700});
   if(await realpath(root)!==root)throw Error('Independent download path must not be symlinked');
   if((await req('add',{bag_id:id,path:root,download_all:true})).ok!==true)throw Error('Download request rejected');
   const d=await req('details?bag_id='+id);
   if(d.bag_id!==id||!d.completed)return false;
   if(!d.download_all||!d.seeding||d.files_count!==1||d.files?.length!==1||d.files[0].name!==receipt.published+'.json'||path.resolve(d.path)!==path.join(root,id))throw Error('Unexpected independent bag layout');
   await verify(id);
   const file=path.join(root,id,receipt.published+'.json');
   if(await realpath(file)!==file)throw Error('Unexpected downloaded file path');
   const n=(await stat(file)).size;
   if(n<1||n>32*1024*1024||n!==d.files[0].size)throw Error('Invalid archive size');
   const bytes=await readFile(file);
   if(sha(bytes)!==receipt.sha256)throw Error('Independent archive checksum mismatch');
   verifyArchive(JSON.parse(bytes),receipt.published);return true;
  },async publish(file,description){
  const r=await req('create',{path:file,description});
  return verify(r.bag_id);
 }};
}
export async function publishArchive(archive,storage,folder){
 verifyArchive(archive,archive.published);
 const dir=path.resolve(folder);await mkdir(dir,{recursive:true});
 const file=path.join(dir,archive.published+'.json'),receipt=file+'.receipt.json',bytes=Buffer.from(JSON.stringify(archive,null,2)+'\n'),digest=sha(bytes);
 try{const prev=JSON.parse(await readFile(receipt,'utf8'));if(prev.sha256!==digest||!(/^[0-9a-f]{64}$/.test(prev.bagId)))throw Error('Mismatching saved receipt');return prev;}catch(e){if(e.code!=='ENOENT')throw e;}
 try{const old=await readFile(file);if(!old.equals(bytes))throw Error('Immutable block file differs');}catch(e){if(e.code!=='ENOENT')throw e;await writeFile(file,bytes,{flag:'wx'});}
 const bagId=await storage.publish(file,'GLC2 '+archive.round+'-'+archive.index);
 const result={round:archive.round,index:archive.index,published:archive.published,sha256:digest,bagId};
 await writeFile(receipt+'.tmp',JSON.stringify(result,null,2)+'\n');await rename(receipt+'.tmp',receipt);return result;
}
