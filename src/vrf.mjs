// RFC 9381, ECVRF-EDWARDS25519-SHA512-TAI (suite 0x03).
// Experimental integration; independent cryptographic audit required.
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha512 } from '@noble/hashes/sha2.js';
const P = ed25519.Point;
const L = 2n ** 252n + 27742317777372353535851937790883648493n;
const suite = Uint8Array.of(3);
const bytes = (...parts) => { const out = new Uint8Array(parts.reduce((n, p) => n+p.length, 0)); let i=0; for(const p of parts){out.set(p,i); i+=p.length;} return out; };
const tag = n => Uint8Array.of(n);
const little = b => b.reduceRight((n,x) => n*256n+BigInt(x),0n);
const encode = (n, len) => Uint8Array.from({length:len},(_,i)=>Number((n>>BigInt(i*8))&255n));
const mod = n => ((n%L)+L)%L;
const mul = (p,k) => k===0n ? P.ZERO : p.multiply(k);
const eq = (a,b) => a.length===b.length && a.every((v,i)=>v===b[i]);
function h2c(pk, alpha){
  for(let ctr=0;ctr<256;ctr++){
    const candidate=sha512(bytes(suite,tag(1),pk,alpha,tag(ctr),tag(0))).slice(0,32);
    try { const point=P.fromBytes(candidate,false).clearCofactor(); if(!point.is0())return point; } catch {}
  }
  throw new Error('hash-to-curve failed');
}
const challenge=(...points)=>little(sha512(bytes(suite,tag(2),...points.map(p=>p.toBytes()),tag(0))).slice(0,16));
const output=gamma=>sha512(bytes(suite,tag(3),gamma.clearCofactor().toBytes(),tag(0)));
export function vrfPublicKey(secret){ if(secret.length!==32)throw new Error('32-byte VRF secret required'); return ed25519.getPublicKey(secret); }
export function vrfProve(secret,alpha){
  const publicKey=vrfPublicKey(secret);
  const hashed=sha512(secret), scalar=hashed.slice(0,32);
  scalar[0]&=248; scalar[31]&=127; scalar[31]|=64;
  const x=mod(little(scalar));
  const Y=P.fromBytes(publicKey,false), H=h2c(publicKey,alpha), gamma=mul(H,x);
  const k=mod(little(sha512(bytes(hashed.slice(32),H.toBytes()))));
  const c=challenge(Y,H,gamma,mul(P.BASE,k),mul(H,k));
  const s=mod(k+c*x);
  return {publicKey,proof:bytes(gamma.toBytes(),encode(c,16),encode(s,32)),output:output(gamma)};
}
export function vrfVerify(publicKey,alpha,proof,expected){
  try{
    if(publicKey.length!==32||proof.length!==80)return null;
    const Y=P.fromBytes(publicKey,false), gamma=P.fromBytes(proof.slice(0,32),false);
    if(Y.is0()||!Y.isTorsionFree()||gamma.is0()||!gamma.isTorsionFree())return null;
    const c=little(proof.slice(32,48)),s=little(proof.slice(48));
    if(s>=L)return null;
    const H=h2c(publicKey,alpha);
    const U=mul(P.BASE,s).subtract(mul(Y,c)),V=mul(H,s).subtract(mul(gamma,c));
    if(challenge(Y,H,gamma,U,V)!==c)return null;
    const beta=output(gamma);
    return expected&&!eq(beta,expected)?null:beta;
  }catch{return null;}
}
