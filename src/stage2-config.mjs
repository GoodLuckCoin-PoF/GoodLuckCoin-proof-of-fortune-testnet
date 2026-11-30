// Proposed test-only parameters; not a TON fee estimate and not a mainnet quote.
// Values use nanoTON and milli-GLC; actual Jetton decimals must be verified.
export const STAGE2_DEFAULTS=Object.freeze({
 signingWindowSeconds:300,
 feeTierSize:100,
 feeIncreaseBpsPerTier:1000,
 baseVerificationNano:100_000_000n,
 baseRenewalNano:100_000_000n,
 baseEntryNano:50_000_000n,
 baseProtocolFeeMilliGLC:10n,
 baseMinBalanceMilliGLC:10_000n,
 minBalanceIncrementMilliGLC:1_000n,
});
const int=(v,lo,hi)=>{if(!Number.isSafeInteger(v)||v<lo||v>hi)throw Error('Invalid parameter');return v};
const amount=v=>{if(typeof v!=='bigint'||v<0n)throw Error('Invalid amount');return v};
export function quoteFees(registeredCount,params=STAGE2_DEFAULTS){
 const n=int(registeredCount,0,999),tier=Math.floor(n/int(params.feeTierSize,1,1000)),
 increase=BigInt(int(params.feeIncreaseBpsPerTier,0,10000)),factor=10000n+BigInt(tier)*increase;
 const scaled=v=>(amount(v)*factor+9999n)/10000n;
 return Object.freeze({registeredCount:n,tier,signingWindowSeconds:int(params.signingWindowSeconds,1,86400),
  verificationNano:scaled(params.baseVerificationNano),renewalNano:scaled(params.baseRenewalNano),
  entryNano:scaled(params.baseEntryNano),protocolFeeMilliGLC:scaled(params.baseProtocolFeeMilliGLC),
  minimumBalanceMilliGLC:amount(params.baseMinBalanceMilliGLC)+BigInt(tier)*amount(params.minBalanceIncrementMilliGLC)});
}
