// Existing on-chain opcodes; no mint, transfer from operator wallet or implicit debit.
export function gasRecovery({state,balance,due,count,member,finalized}){
 balance=BigInt(balance);due=BigInt(due);
 if(!Number.isInteger(count)||count<0||count>1000)throw Error('Invalid round count');
 if(state===0&&!finalized&&member){
  // Covers one currently most expensive dispatch plus required reserve. Not entire future round.
  const required=250000000n+BigInt(count)*15000000n;
  const shortage=required>balance?required-balance:0n;
  if(shortage===0n)return {state,shortage,action:null,value:0n};
  return {state,shortage,action:28,value:shortage+50000000n>200000000n?shortage+50000000n:200000000n};
 }
 if(finalized&&state===1&&member)return {state,action:29,value:200000000n,shortage:0n};
 if(finalized&&state===2&&member){
  const shortage=due+60000000n>balance?due+60000000n-balance:0n;
  // Explicit one batch of at most eight payments. Attached value is not a promise of refund.
  return {state,action:30,value:shortage+250000000n,shortage};
 }
 return {state,action:null,value:0n,shortage:0n};
}
