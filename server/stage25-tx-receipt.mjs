import {Cell,Dictionary,loadTransaction,loadMessage} from '@ton/core';
export const parseTx=row=>loadTransaction(Cell.fromBase64(row.data).beginParse());
export const executed=tx=>{const d=tx.description;return d.type==='generic'&&!d.aborted&&d.computePhase.type==='vm'&&d.computePhase.success&&(!d.actionPhase||d.actionPhase.success);};
const bodyHash=m=>m?.body?.hash().toString('hex');
// Read original message cells from the transaction BOC, avoiding provider metadata
// and reserialization which may change inline/reference encoding.
function messageCells(tx){
 const s=tx.raw.refs[0].beginParse();
 const input=s.loadBit()?s.loadRef():null;
 const output=s.loadDict(Dictionary.Keys.Uint(15),Dictionary.Values.Cell());
 s.endParse();return {input,output};
}
const accountKey=a=>BigInt('0x'+a.hash.toString('hex'));
export async function findTx(rpc,address,match,{pages=4,limit=8}={}){
 if(pages<1||pages>8)throw Error('Bad transaction page limit');
 let cursor;
 for(let i=0;i<pages;i++){
  const rows=await rpc.transactions(address,{limit,...cursor});
  for(const row of rows){const tx=parseTx(row);if(tx.address!==accountKey(address))throw Error('Transaction account mismatch');if(match(tx,row))return {row,tx};}
  if(rows.length<limit)return null;
  const tail=rows.at(-1)?.transaction_id;
  if(!tail||String(tail.lt)===cursor?.lt)return null;
  cursor={lt:String(tail.lt),hash:tail.hash};
 }
 return null;
}
export async function exactReceipt(rpc,owner,target,hash,payload){
 // For registry self-messages both halves are in the same account history.
 // Reuse the exact same pages within this receipt attempt, never across attempts.
 if(owner.equals(target)){
  const original=rpc,cache=new Map();
  rpc={transactions:(address,args)=>{const k=JSON.stringify(args);if(!cache.has(k))cache.set(k,original.transactions(address,args));return cache.get(k);}};
 }
 const w=await findTx(rpc,owner,tx=>tx.inMessage?.info.type==='external-in'&&bodyHash(tx.inMessage)===hash);
 if(!w)return {status:'pending'};
 if(!executed(w.tx))return {status:'failed',reason:'wallet-failed'};
 const outs=[...messageCells(w.tx).output.values()].filter(c=>{
  const m=loadMessage(c.beginParse());
  return m.info.type==='internal'&&m.info.dest.equals(target)&&bodyHash(m)===payload;
 });
 if(!outs.length)return {status:'failed',reason:'wallet-did-not-send'};
 if(outs.length!==1)return {status:'pending',reason:'ambiguous-message'};
 const sent=outs[0].hash();
 const dest=await findTx(rpc,target,tx=>tx.inMessage?.info.type==='internal'&&tx.inMessage.info.src.equals(owner)&&tx.inMessage.info.dest.equals(target)&&bodyHash(tx.inMessage)===payload&&messageCells(tx).input?.hash().equals(sent));
 if(!dest)return {status:'pending'};
 if(dest.tx.inMessage.info.bounced)return {status:'failed',reason:'bounced'};
 return executed(dest.tx)?{status:'confirmed',reason:'target-execution',confirmedAt:dest.tx.now}:{status:'failed',reason:'target-execution'};
}
