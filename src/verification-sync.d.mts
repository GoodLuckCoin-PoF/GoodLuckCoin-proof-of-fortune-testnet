import type {Cell} from '@ton/core';
export type VerificationIntent={startedAt:number;previousExpiry:number;fee:string;payload:string};
export function verificationIntent(msg:{address:string;body:Cell},vault:string,profile:{expiry:number}|undefined,now:number):VerificationIntent|null;
export function validVerificationIntent(i:unknown):boolean;
export function verificationJournal(j:any,s:any,vault:string):any;
export function verificationConfirmed(j:any,s:any,owner:string,vault:string,now:number,seenAt:number):boolean;
