export function vrfPublicKey(secret:Uint8Array):Uint8Array;
export function vrfProve(secret:Uint8Array,alpha:Uint8Array):{publicKey:Uint8Array;proof:Uint8Array;output:Uint8Array};
export function vrfVerify(publicKey:Uint8Array,alpha:Uint8Array,proof:Uint8Array,expected?:Uint8Array):Uint8Array|null;
