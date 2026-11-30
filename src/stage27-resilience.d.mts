export const ADMISSION_MARGIN:number;
export function admissionOpen(now:number,start:number,close:number):boolean;
export type ClockSample={base:number;receivedAt:number};
export function serverClock(serverAt:number,receivedAt:number,rtt:number):ClockSample|null;
export function clockNow(sample:ClockSample|null,monotonic?:number,wall?:number):number;
type Scope={vault:string;owner:string;round:number};
export function exportVrfBackup(s:Scope,secret:string,password:string):Promise<string>;
export function importVrfBackup(s:Scope,serialized:string,password:string):Promise<string>;
