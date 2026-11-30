export function admissionConfirmed(intent:{round:number;pk:string}|undefined,s:any,owner:string,vault:string):boolean;
export function actionBlockReason(args:{owner:string;busy:boolean;pending:boolean;journalError:string;journalOwner:string;s:any;vault:string;seenAt:number;now:number;networkErr:string;scope?:'round'|'vrf'}):string;
export function vrfBlockReason(args:{base:string;r:any;m:any;a:any;now:number;keyStatus:string}):string;

export function signatureConfirmed(intent:{round:number;target:string;group:number;manifest:string}|undefined,s:any,owner:string,vault:string,ownerKey:string):boolean;

export function signingSlot<T>(g:T,timeout:number|undefined,now:number):T & {expiredAwaitingSettlement?:boolean;awaitingSlot?:boolean};
