type Scope={vault:string;owner:string;round:number;publicKey:string};
type CloudApi={getItem:(key:string,callback:(err:unknown,result:string)=>void)=>void;setItem:(key:string,value:string,callback:(err:unknown,result:boolean)=>void)=>void};
export function cloudKey(scope:Scope):Promise<string>;
export function saveCloudBackup(api:CloudApi|undefined,scope:Scope,secret:string,password:string):Promise<string>;
export function loadCloudBackup(api:CloudApi|undefined,scope:Scope,password:string):Promise<string>;
