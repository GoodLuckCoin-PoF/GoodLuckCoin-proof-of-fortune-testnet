import {exportVrfBackup,importVrfBackup} from './stage27-resilience.mjs';
const enc=new TextEncoder();
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,'0')).join('');
export async function cloudKey(scope){
 return 'glc_vrf_'+hex(await crypto.subtle.digest('SHA-256',enc.encode(JSON.stringify([scope.vault,scope.owner,scope.round,scope.publicKey]))));
}
function call(api,method,args){
 if(!api||typeof api[method]!=='function')throw Error('Telegram CloudStorage недоступно');
 return new Promise((resolve,reject)=>{
  const t=setTimeout(()=>reject(Error('Telegram CloudStorage timeout')),8000);
  try{api[method](...args,(err,result)=>{clearTimeout(t);if(err)reject(Error('Telegram CloudStorage unavailable'));else resolve(result);});}
  catch(e){clearTimeout(t);reject(e);}
 });
}
export async function saveCloudBackup(api,scope,secret,password){
 const key=await cloudKey(scope),existing=await call(api,'getItem',[key]);
 // Never overwrite a previously stored key with a different secret or password.
 if(existing){
  if(await importVrfBackup(scope,existing,password)!==secret)throw Error('В облаке уже сохранён другой VRF-ключ');
  return existing;
 }
 const blob=await exportVrfBackup(scope,secret,password);
 if(await call(api,'setItem',[key,blob])!==true)throw Error('Telegram did not save backup');
 const verified=await call(api,'getItem',[key]);
 if(verified!==blob)throw Error('Telegram backup readback mismatch');
 return blob;
}
export async function loadCloudBackup(api,scope,password){
 const blob=await call(api,'getItem',[await cloudKey(scope)]);
 if(typeof blob!=='string'||!blob)throw Error('Зашифрованная копия в Telegram не найдена');
 return importVrfBackup(scope,blob,password);
}
