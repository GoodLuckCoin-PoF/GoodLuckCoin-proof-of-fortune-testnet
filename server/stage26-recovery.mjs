import {decodeRoundCell} from './stage2-history.mjs';
export function parsePool(cell){
 const s=cell.beginParse(),operator=s.loadBuffer(32).toString('hex'),nonce=s.loadUint(32),state=s.loadUint(2),total=s.loadUintBig(64),gross=s.loadUintBig(64),refund=s.loadUintBig(64),due=s.loadUintBig(64),todo=s.loadMaybeRef();s.endParse();
 return {operator,nonce,state,total,gross,refund,due,todo};
}
export function poolFromAccount(a,art){
 if(a.state!=='active'||a.code.hash().toString('hex')!==art.round.codeHash)throw Error('Unexpected registry code');
 const {round}=decodeRoundCell(a.data);
 if(!round.gasPool)throw Error('Missing Gas Pool');
 return {...parsePool(round.gasPool),count:round.count,balance:a.balance};
}
export function dispatchAmount(route){
 const op=route.body.beginParse().loadUint(32);
 return route.kind===0&&[20,22,23].includes(op)||route.kind===1&&op===9?180000000n:100000000n;
}
export function canDispatch(p,route){
 if(route.kind===5)return p.state===3&&p.due===0n&&p.balance>=20000000n;
 if(route.kind===3)return p.balance>=20000000n;
 if(route.kind===4)return p.balance>=p.due+60000000n;
 return p.balance>=dispatchAmount(route)+70000000n+BigInt(p.count)*15000000n;
}
// The same signed BOC is replay-safe. Only expire an unconsumed nonce or a
// unique payout query; a consumed nonce without target receipt requires review.
export function reconciliationDecision(p,{status,now,nonce,queryPending}){
 if(status==='confirmed'||status==='failed')return status;
 if(p.kind==='payout'&&queryPending===false)return 'resolved-by-state';
 if(now<=p.expiration)return 'rebroadcast';
 if(now<p.expiration+180)return 'wait';
 if(p.kind==='pool'&&nonce===p.nonce)return 'expired-unconsumed';
 if(p.kind==='payout'&&queryPending===true)return 'expired-query-still-pending';
 return 'reconciliation-required';
}
export function vaultOperator(data){
 const c=data.beginParse().loadRef().beginParse();c.loadRef();c.loadRef();const k=c.loadRef().beginParse(),genesis=k.loadBuffer(32).toString('hex'),current=k.remainingBits?k.loadBuffer(32).toString('hex'):genesis;k.endParse();return {genesis,current};
}
