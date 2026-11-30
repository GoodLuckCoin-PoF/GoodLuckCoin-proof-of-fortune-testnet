import {Address,beginCell} from '@ton/core';
export const VERIFIED_TTL=30*86400;
const validInt=n=>Number.isSafeInteger(n)&&n>=0;
const verificationPayload=fee=>beginCell().storeUint(5,32).storeUint(0,32).storeUint(BigInt(fee),64).endCell().hash().toString('hex');
// Persist the exact intended operation before invoking the wallet.
export function verificationIntent(msg,vault,profile,now){
 try{
  if(Address.parse(msg.address).toRawString()!==vault||!profile||!validInt(profile.expiry)||!validInt(now))return null;
  const b=msg.body.beginParse();
  if(b.remainingBits!==128||b.remainingRefs||b.loadUint(32)!==5||b.loadUint(32)!==0)return null;
  const fee=b.loadUintBig(64);
  if(fee>100000000000n)return null;
  return {startedAt:now,previousExpiry:profile.expiry,fee:fee.toString(),payload:msg.body.hash().toString('hex')};
 }catch{return null;}
}
export function validVerificationIntent(i){
 try{return !!i&&validInt(i.startedAt)&&validInt(i.previousExpiry)&&/^\d{1,12}$/.test(i.fee)&&BigInt(i.fee)<=100000000000n&&i.payload===verificationPayload(i.fee);}catch{return false;}
}
// Recover pre-hotfix journals only if exact known op5 payload and target match.
// Unknown / unrelated transactions remain locked; never infer payment from balance alone.
export function verificationJournal(j,s,vault){
 if(!j||!validInt(j.validUntil))return null;
 if(j.verification)return validVerificationIntent(j.verification)&&j.verification.startedAt<=j.validUntil&&j.validUntil-j.verification.startedAt<=120?j.verification:null;
 if(j.admission||j.vrf||j.signature||!j.check||j.check.expected)return null;
 try{
  if(Address.parse(j.check.target).toRawString()!==vault||s?.config?.verificationFee===undefined||j.check.payload!==verificationPayload(s.config.verificationFee))return null;
  return {startedAt:j.validUntil-120,previousExpiry:null,fee:s.config.verificationFee,payload:j.check.payload};
 }catch{return null;}
}
export function verificationConfirmed(j,s,owner,vault,now,seenAt){
 const i=verificationJournal(j,s,vault);
 if(!i||!s||s.network!=='testnet'||s.owner!==owner||s.vault!==vault||!seenAt||!validInt(now))return false;
 const at=s.profileSnapshotAt??s.snapshotAt;
 if((s.stale&&!s.profileFresh)||!validInt(at)||at>now*1000+2000||now*1000-at>30000)return false;
 const expires=s.profile?.expiry;
 if(!validInt(expires)||s.profile.banned||expires<=now||i.previousExpiry!==null&&expires<=i.previousExpiry)return false;
 const applied=expires-VERIFIED_TTL;
 // Validator time, not local cache age; the same wallet can only renew an eligible profile.
 return applied>=i.startedAt-2&&applied<=j.validUntil&&at>=applied*1000-2000;
}
