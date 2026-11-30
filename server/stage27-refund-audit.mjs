export function isRefundBatch(input){
 try{
  const body=input.body.beginParse();
  if(input.info.type==='internal')return body.loadUint(32)===30;
  if(input.info.type!=='external-in')return false;
  body.skip(512);const envelope=body.loadRef().beginParse();
  envelope.skip(256+32+32+32);
  return envelope.loadUint(8)===4;
 }catch{return false;}
}
