import {Cell,Dictionary} from '@ton/core';
import {findTx} from './stage25-tx-receipt.mjs';
import {keyAddr} from '../src/stage2-sdk.mjs';

export function deliveredPayout(tx,{wallet,source,vault,query,amount}){
 try{
  const m=tx.inMessage,d=tx.description;
  if(tx.address!==BigInt('0x'+wallet.hash.toString('hex'))||m?.info.type!=='internal'||m.info.bounced||!m.info.src.equals(source)||!m.info.dest.equals(wallet))return false;
  if(d.type!=='generic'||d.aborted||d.computePhase.type!=='vm'||!d.computePhase.success||!d.actionPhase?.success)return false;
  const s=m.body.beginParse();
  if(s.loadUint(32)!==0x178d4519||s.loadUintBig(64)!==query||s.loadCoins()!==amount||!s.loadAddress().equals(vault))return false;
  return true;
 }catch{return false;}
}

export async function payoutEvidence(rpc,art,vault,query){
 if(typeof query!=='bigint'||query<1n||query>=(1n<<64n))throw Error('Invalid query');
 const state=await rpc.account(vault);
 if(state.state!=='active'||state.code.hash().toString('hex')!==art.vault.codeHash)throw Error('Unexpected vault');
 const cfg=state.data.beginParse().loadRef().beginParse();cfg.loadAddress();const master=cfg.loadAddress(),source=cfg.loadMaybeAddress();
 if(!source)throw Error('Unbound vault');
 const pending=(await rpc.get(vault,'get_pending')).readCellOpt();
 if(!pending)return {status:'not-pending'};
 const cell=Dictionary.loadDirect(Dictionary.Keys.BigUint(64),Dictionary.Values.Cell(),pending).get(query);
 if(!cell)return {status:'not-pending'};
 const s=cell.beginParse(),kind=s.loadUint(8),owner=keyAddr(s.loadUintBig(256));s.loadUint(32);const amount=s.loadUintBig(120);
 if(kind<2||kind>4||amount<=0n)throw Error('Not a payout');
 const w=await rpc.get(master,'get_wallet_address',[owner]),wallet=w.readAddress();
 const m=await rpc.get(master,'get_wallet_address',[vault]);if(!m.readAddress().equals(source))throw Error('Source wallet mismatch');
 const walletState=await rpc.account(wallet),sourceState=await rpc.account(source);
 const md=await rpc.get(master,'get_jetton_data');md.readBigNumber();md.readBigNumber();md.readCell();md.readCell();const code=md.readCell();
 for(const a of [walletState,sourceState])if(a.state!=='active'||!a.code.equals(code))throw Error('Unexpected Jetton wallet code');
 for(const [address,expected] of [[wallet,owner],[source,vault]]){
  const data=await rpc.get(address,'get_wallet_data');data.readBigNumber();if(!data.readAddress().equals(expected)||!data.readAddress().equals(master))throw Error('Jetton wallet owner/master mismatch');
 }
 const match=await findTx(rpc,wallet,tx=>deliveredPayout(tx,{wallet,source,vault,query,amount}),{pages:8,limit:16});
 if(match)return {status:'delivered',query:String(query),kind,owner:owner.toRawString(),wallet:wallet.toRawString(),amount:String(amount),trace:Cell.fromBase64(match.row.data).hash().toString('hex')};
 return {status:'not-found',query:String(query),owner:owner.toRawString(),amount:String(amount)};
}
