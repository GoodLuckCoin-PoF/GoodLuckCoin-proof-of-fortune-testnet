// Browser clock based on the trusted same-origin server, not the device wall clock.
export const ADMISSION_MARGIN=20;
export function admissionOpen(now,start,close){return Number.isFinite(now)&&now>=start&&now<close-ADMISSION_MARGIN;}
export function serverClock(serverAt,receivedAt,rtt){
 if(!Number.isSafeInteger(serverAt)||!Number.isFinite(receivedAt)||!Number.isFinite(rtt)||rtt<0||rtt>40000)return null;
 return {base:serverAt+Math.min(rtt/2,1500),receivedAt};
}
export function clockNow(sample,monotonic=performance.now(),wall=Date.now()){
 return sample?sample.base+Math.max(0,monotonic-sample.receivedAt):wall;
}
const enc=new TextEncoder(),dec=new TextDecoder();
const bytes=h=>{if(!/^(?:[a-f0-9]{2})+$/.test(h))throw Error('Invalid hex');return Uint8Array.from(h.match(/../g),x=>parseInt(x,16));};
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
function scope(s){
 if(!/^0:[a-f0-9]{64}$/.test(s?.vault)||!/^0:[a-f0-9]{64}$/.test(s?.owner)||!Number.isSafeInteger(s?.round)||s.round<1||s.round>4294967295)throw Error('Invalid VRF backup scope');
 return JSON.stringify([s.vault,s.owner,s.round]);
}
async function derive(password,salt){
 if(typeof password!=='string'||password.length<12||password.length>256)throw Error('Use a password of 12–256 characters');
 const base=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
export async function exportVrfBackup(s,secret,password){
 const binding=scope(s);if(!/^[a-f0-9]{64}$/.test(secret))throw Error('Invalid VRF key');
 const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12));
 const key=await derive(password,salt);
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:enc.encode(binding)},key,bytes(secret));
 return JSON.stringify({v:1,vault:s.vault,owner:s.owner,round:s.round,salt:hex(salt),iv:hex(iv),ciphertext:hex(ciphertext)});
}
export async function importVrfBackup(s,serialized,password){
 if(typeof serialized!=='string'||serialized.length>2048)throw Error('Invalid VRF backup');
 const j=JSON.parse(serialized);
 if(j.v!==1||scope(j)!==scope(s)||!(/^[a-f0-9]{32}$/.test(j.salt))||!(/^[a-f0-9]{24}$/.test(j.iv))||!(/^[a-f0-9]{96}$/.test(j.ciphertext)))throw Error('Invalid or foreign VRF backup');
 const key=await derive(password,bytes(j.salt));
 return hex(await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(j.iv),additionalData:enc.encode(scope(s))},key,bytes(j.ciphertext)));
}
