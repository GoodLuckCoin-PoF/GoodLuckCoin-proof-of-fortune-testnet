import {Dictionary} from '@ton/core';
import {keyAddr,hex} from '../src/stage2-sdk.mjs';

const values=Dictionary.Values.Cell();
export function ledgerSnapshot(data){
 const p=data.beginParse(), reserve=p.loadUintBig(120),fees=p.loadUintBig(120),locked=p.loadUintBig(120);
 p.loadUintBig(64); const cfg=p.loadRef().beginParse(); cfg.loadAddress();cfg.loadAddress();cfg.loadMaybeAddress();const paused=cfg.loadBit();
 const profiles=p.loadDict(Dictionary.Keys.BigUint(256),values), rounds=p.loadDict(Dictionary.Keys.Uint(32),values), pending=p.loadDict(Dictionary.Keys.BigUint(64),values);
 const authorized=p.loadUint(32),finalized=p.loadUint(32),head=hex(p.loadUintBig(256));
 let stake=0n,earned=0n;
 for(const [,c] of profiles){const s=c.beginParse();s.skip(16+8+32+32+1+32);stake+=s.loadUintBig(120);earned+=s.loadUintBig(120);}
 return {profiles,rounds,pending,summary:{reserve:String(reserve),fees:String(fees),locked:String(locked),stake:String(stake),earned:String(earned),profiles:profiles.size,pending:pending.size,paused,authorized,finalized,head}};
}
export function profileView(cell){
 if(!cell)return {luck:0,streak:0,silences:0,eligible:0,banned:false,expiry:0,stake:'0',earned:'0',active:0,pending:'0'};
 const c=cell.beginParse(),luck=c.loadUint(16),streak=c.loadUint(8),silences=c.loadUint(32),eligible=c.loadUint(32),banned=c.loadBit(),expiry=c.loadUint(32),stake=String(c.loadUintBig(120)),earned=String(c.loadUintBig(120));
 c.skip(32+1+8);const active=c.loadUint(32),pending=String(c.loadUintBig(64));return {luck,streak,silences,eligible,banned,expiry,stake,earned,active,pending};
}
export function ledgerView(snapshot,wallets,offset=0){
 const profiles={};
 for(const wallet of wallets){if(!/^0:[a-f0-9]{64}$/.test(wallet))throw Error('Invalid wallet');profiles[wallet]=profileView(snapshot.profiles.get(BigInt('0x'+wallet.slice(2))));}
 const pending=[];
 for(const [id,cell] of snapshot.pending){const c=cell.beginParse(),kind=c.loadUint(8),owner=keyAddr(c.loadUintBig(256)).toRawString(),round=c.loadUint(32),amount=String(c.loadUintBig(120));if(kind>=2&&kind<=4)pending.push({id:String(id),kind,owner,round,amount});}
 pending.sort((a,b)=>BigInt(a.id)>BigInt(b.id)?-1:1);
 const rounds=[...snapshot.rounds].sort(([a],[b])=>b-a).slice(0,10).map(([id,c])=>{const s=c.beginParse();return {id,address:keyAddr(s.loadUintBig(256)).toString({testOnly:true}),start:s.loadUint(32),end:s.loadUint(32),count:s.loadUint(16),settled:s.loadUint(16)}});
 return {network:'testnet',summary:snapshot.summary,profiles,pending:pending.slice(offset,offset+25),payoutCount:pending.length,rounds};
}
