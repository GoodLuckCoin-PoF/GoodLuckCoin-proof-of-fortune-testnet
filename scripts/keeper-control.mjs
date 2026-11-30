import {open,rename,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {randomBytes} from 'node:crypto';
export const utcDay=(ms=Date.now())=>new Date(ms).toISOString().slice(0,10);
export const emptyState=()=>({v:1,day:'',gross:'0',pending:null});
export function validateState(s){
 if(!s||s.v!==1||typeof s.day!=='string'||!/^\d+$/.test(s.gross)||!Object.hasOwn(s,'pending'))throw Error('Invalid keeper journal');
 if(s.pending){const p=s.pending;if(!Number.isSafeInteger(p.seq)||p.seq<0||!Number.isSafeInteger(p.expiration)||typeof p.target!=='string'||typeof p.before!=='string'||typeof p.description!=='string'||!/^\d+$/.test(p.value))throw Error('Invalid pending journal');if(p.bodyHash!==undefined&&(!/^[a-f0-9]{64}$/.test(p.bodyHash)||!/^[a-f0-9]{64}$/.test(p.payloadHash)))throw Error('Invalid receipt hashes');}
 return s;
}
export function rollDay(s,day=utcDay()){
 validateState(s);if(s.day!==day){if(s.day>day)throw Error('Clock moved backwards');return {...s,day,gross:'0'};}return s;
}
export function reserve(s,p,cap,day=utcDay()){
 s=rollDay(s,day);if(s.pending)throw Error('Previous transaction unresolved');
 const amount=BigInt(p.value);if(amount<=0n||amount>200000000n)throw Error('Invalid keeper amount');
 const total=BigInt(s.gross)+amount;if(total>cap)return null;
 return validateState({...s,gross:String(total),pending:p});
}
export function reconciliation(p,seq,fingerprint){
 if(seq===p.seq+1&&fingerprint!==p.before)return 'confirmed';
 if(seq===p.seq||seq===p.seq+1)return 'waiting';
 return 'ambiguous';
}
export async function writeAtomic(dir,name,value){
 const tmp=join(dir,'.'+name+'.'+randomBytes(8).toString('hex'));const f=await open(tmp,'wx',0o600);
 try{await f.writeFile(JSON.stringify(value)+'\n');await f.sync();}finally{await f.close();}
 await rename(tmp,join(dir,name));const d=await open(dir,'r');try{await d.sync();}finally{await d.close();}
}
export async function readState(dir){
 try{return validateState(JSON.parse(await readFile(join(dir,'journal.json'),'utf8')));}catch(e){if(e.code==='ENOENT')return emptyState();throw e;}
}
