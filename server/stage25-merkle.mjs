import {createHash} from 'node:crypto';
import {beginCell,contractAddress} from '@ton/core';
import {dict16,dict256,keyAddr,hex,attemptInit} from '../src/stage2-sdk.mjs';
import {vaultRounds,readCheckedRound} from './stage2-history.mjs';
import {readStoredGroup} from './stage2-keeper.mjs';
import {readAttemptCell} from './stage25-read.mjs';
import {verifyArchive} from './stage2-archive.mjs';

const sha=(...parts)=>createHash('sha256').update(Buffer.concat(parts)).digest();
const bytes=(s,n)=>{if(typeof s!=='string'||s.length!==n*2||!/^[a-f0-9]+$/.test(s))throw Error('Invalid Merkle input');return Buffer.from(s,'hex');};
const tag=n=>Buffer.from([n]);
const domain=Buffer.from('GLC-MERKLE-V1','ascii');
export function merkleRoots(proofs){
 if(!Array.isArray(proofs)||proofs.length<1||proofs.length>19)throw Error('Invalid member count');
 const sorted=[...proofs].sort((a,b)=>a.owner<b.owner?-1:a.owner>b.owner?1:0);
 if(new Set(sorted.map(p=>p.owner)).size!==sorted.length)throw Error('Duplicate member');
 const root=(kind,field,length)=>{
  let nodes=sorted.map(p=>{
   if(!/^0:[a-f0-9]{64}$/.test(p.owner))throw Error('Invalid owner');
   const owner=bytes(p.owner.slice(2),32);
   return sha(domain,tag(0),tag(kind),owner,...(field?[bytes(p[field],length)]:[]));
  });
  while(nodes.length>1){const next=[];for(let i=0;i<nodes.length;i+=2)next.push(sha(domain,tag(1),tag(kind),nodes[i],nodes[i+1]??nodes[i]));nodes=next;}
  return nodes[0].toString('hex');
 };
 return {participants:root(1,null,0),outputs:root(2,'output',64),proofs:root(3,'proof',80)};
}
import {exportBlock} from './stage2-archive.mjs';
export function createMerkleReader(rpc,art,vault){
 const cache=new Map(),jobs=new Map();
 return (round,index,hash)=>{
  const k=round+'/'+index+'/'+hash;
  if(cache.has(k))return Promise.resolve(cache.get(k));
  if(jobs.has(k))return jobs.get(k);
  if(jobs.size)return Promise.reject(Error('Merkle reader busy'));
  const job=(async()=>{
   const v=await rpc.account(vault);
   if(v.state!=='active'||v.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Vault unavailable');
   const chain=vaultRounds(v.data),rec=chain.records.get(round);
   if(!rec||round>chain.finalized)throw Error('Round not finalized');
   const registry=keyAddr(rec.beginParse().loadUintBig(256)),archive=await exportBlock(rpc,art,registry,index);
   if(archive.round!==round||archive.published!==hash)throw Error('Canonical block mismatch');
   const d={schema:'GLC-MERKLE-POF-V1',network:'testnet',vault:vault.toRawString(),round,index,published:hash,participantCount:archive.proofs.length,commitment:'signed-on-chain',roots:archive.header.merkle_roots,algorithm:{hash:'TON-cell SHA256 representation hash',sort:'ascending raw wallet',leaf:'uint32 0x504f4c31 || uint8 kind || owner_hash_256 || optional value ref',node:'uint32 0x504f4e31 || uint8 kind || left_hash_256 || right_hash_256',odd:'duplicate last node'},archive};
   if(cache.size>=64)cache.delete(cache.keys().next().value);cache.set(k,d);return d;
  })().finally(()=>jobs.delete(k));jobs.set(k,job);return job;
 };
}
