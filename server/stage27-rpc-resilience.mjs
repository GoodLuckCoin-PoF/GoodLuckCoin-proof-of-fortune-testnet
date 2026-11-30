// One explicitly configured independent, TON Center v2-compatible Testnet reader.
// Never send a signed BOC to an alternate service. Never forward primary credentials.
export function readEndpoint(url,key){
 if(!url)return null;
 const u=new URL(url);
 if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search||!u.pathname.endsWith('/jsonRPC'))throw Error('Invalid Testnet backup RPC URL');
 return {url:u.href,key:key||undefined};
}
export function resilientTransport(primary,backup,{clock=Date.now,cooldown=15000}={}){
 let until=0;
 return async(method,perform)=>{
  if(method==='sendBoc')return perform(primary);
  if(clock()<until){if(backup)return perform(backup);throw Error('Primary Testnet RPC cooling down');}
  try{return await perform(primary);}
  catch(err){
   if(!err.retryable)throw err;
   until=clock()+cooldown;
   if(!backup)throw err;
   return perform(backup);
  }
 };
}
// Account logical time, not network response arrival order, determines freshness.
export function accountGuard({limit=512}={}){
 const seen=new Map();
 return (key,value)=>{
  const lt=value.lastTx?.lt;
  if(lt!=null&&!/^\d{1,20}$/.test(String(lt)))throw Error('Invalid account LT');
  if(value.state==='active'&&lt==null)throw Error('Active account missing logical time');
  const old=seen.get(key);
  if(old&&((old.lt!=null&&(lt==null||BigInt(lt)<BigInt(old.lt)))||(old.active&&value.state==='uninitialized')))throw Error('RPC account snapshot regressed');
  if(old&&lt!=null&&String(lt)===String(old.lt)&&old.hash&&value.lastTx?.hash!==old.hash)throw Error('Conflicting account transaction hash');
  if(seen.size>=limit&&!seen.has(key))seen.delete(seen.keys().next().value);
  seen.set(key,{lt,hash:value.lastTx?.hash,active:value.state==='active'});
  return value;
 };
}
