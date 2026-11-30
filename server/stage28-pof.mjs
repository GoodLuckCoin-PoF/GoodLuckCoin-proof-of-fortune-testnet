import {beginCell,Cell,Address,contractAddress} from '@ton/core';
import {ed25519} from '@noble/curves/ed25519.js';
import {dict256,dict16,keyAddr,hex,allocationSeed,manifestCell,publicationHash,attemptInit} from '../src/stage2-sdk.mjs';
import {vrfVerify} from '../src/vrf.mjs';
import {candidateOrder,groupMembers} from '../src/round-policy.mjs';
export const ROOT_NAMES=['participants','outputs','proofs','seeds','pubkeys'];
const fields=[null,'output','proof','seed','pk'];
const byte=(s,n)=>{if(typeof s!=='string'||s.length!==n*2||!/^[a-f0-9]+$/.test(s))throw Error('Invalid hex field');return Buffer.from(s,'hex');};
const big=s=>BigInt('0x'+s);
export function readEvidence(beta){
 const b=beta.beginParse(),output=b.loadBuffer(64).toString('hex'),m=b.loadRef().beginParse();b.endParse();
 const pk=m.loadBuffer(32).toString('hex'),seq=m.loadUint(32),seed=m.loadBuffer(32).toString('hex'),blockHash=m.loadBuffer(32).toString('hex'),query=m.loadUintBig(64).toString();
 const proof=m.loadRef().beginParse(),proofHex=proof.loadBuffer(80).toString('hex');proof.endParse();
 const f=m.loadRef().beginParse(),deposit=f.loadUintBig(120),fee=f.loadUintBig(120),minimum=f.loadUintBig(120),ordinal=f.loadUint(32),admissionLt=f.loadUintBig(64).toString(),attemptKey=f.loadBuffer(32).toString("hex");f.endParse();m.endParse();
 if(BigInt(query)<=0n||minimum<10000000000n||deposit<minimum||fee<=0n)throw Error('Invalid admission funding');
 return {pk,seq,seed,blockHash,query,output,proof:proofHex,deposit:String(deposit),fee:String(fee),minimum:String(minimum),ordinal,admissionLt,attemptKey};
}
export function pofMerkle(proofs){
 if(!Array.isArray(proofs)||proofs.length<1||proofs.length>19)throw Error('Invalid member count');
 const sorted=[...proofs].sort((a,b)=>a.owner<b.owner?-1:a.owner>b.owner?1:0);
 if(new Set(sorted.map(p=>p.owner)).size!==sorted.length)throw Error('Duplicate member');
 return Object.fromEntries(ROOT_NAMES.map((name,i)=>{
  let level=sorted.map(p=>{
   if(!/^0:[a-f0-9]{64}$/.test(p.owner))throw Error('Invalid wallet');
   const b=beginCell().storeUint(0x504f4c31,32).storeUint(i+1,8).storeBuffer(byte(p.owner.slice(2),32));
   if(i)b.storeRef(beginCell().storeBuffer(byte(p[fields[i]],[0,64,80,32,32][i])).endCell());
   return b.endCell().hash();
  });
  while(level.length>1){const next=[];for(let j=0;j<level.length;j+=2)next.push(beginCell().storeUint(0x504f4e31,32).storeUint(i+1,8).storeBuffer(level[j]).storeBuffer(level[j+1]??level[j]).endCell().hash());level=next;}
  return [name,level[0].toString('hex')];
 }));
}
export function rootsCell(roots){return beginCell().storeBuffer(byte(roots.participants,32)).storeBuffer(byte(roots.outputs,32)).storeBuffer(byte(roots.proofs,32)).storeRef(beginCell().storeBuffer(byte(roots.seeds,32)).storeBuffer(byte(roots.pubkeys,32)).endCell()).endCell();}
export function buildPof({registry,r,e,g,index,art}){
 const proofs=[...g.pool].map(([key,c])=>{
  const s=c.beginParse(),luckMilli=s.loadUint(16)-1000,beta=s.loadRef();s.endParse();
  const p=readEvidence(beta),owner=keyAddr(key);
  const a=contractAddress(0,attemptInit(art,registry,owner,r.id,p.seq,big(p.pk)));
  if(a.toRawString()!=="0:"+p.attemptKey)throw Error("Wrong attempt address");
  return {owner:owner.toRawString(),attempt:a.toRawString(),luckMilli,...p};
 }).sort((a,b)=>a.output.localeCompare(b.output)||a.owner.localeCompare(b.owner));
 const roots=pofMerkle(proofs),rootCell=rootsCell(roots);
 if(!rootCell.equals(g.roots))throw Error('Stored Merkle mismatch');
 const auth=g.authorization.beginParse(),signedAt=auth.loadUint(32),timestamp=auth.loadUint(32),sig=auth.loadRef().beginParse().loadBuffer(64).toString('hex');
 auth.endParse();
 const queue=beginCell().storeDictDirect(g.queue).endCell(),pool=beginCell().storeDictDirect(g.pool).endCell(),seed=allocationSeed(r);
 const bodyHash=beginCell().storeBuffer(seed).storeUint(e.epoch,32).storeUint(e.timeout,32).storeMaybeRef(queue).storeMaybeRef(pool).storeRef(rootCell).endCell().hash().toString('hex');
 const archive={
  schema:'PoF_Block',network:'testnet',registry:registry.toRawString(),round:r.id,index,published:hex(g.published),
  header:{magic:'0x504F46',version:1,chain_id:'testnet',round_id:proofs[0].ordinal,slot_id:r.id,block_index:index,prev_block_hash:hex(g.parent),round_base:hex(e.base),seed:hex(r.root),seed_ref:{masterchain_seqno:r.checkpoint},shuffle_seed:seed.toString('hex'),timestamp,signed_at:signedAt,signing_epoch:e.epoch,signing_window:e.timeout,participants_count:proofs.length,
   total_deposit: proofs.reduce((n,p)=>n+BigInt(p.deposit),0n).toString(),reward:'10000000000',burned:'0',fees:proofs.reduce((n,p)=>n+BigInt(p.fee),0n).toString(),unit:'nanoGLC',body_hash:bodyHash,producer_sig:sig,producer:keyAddr(g.winner).toRawString(),signed_manifest:hex(g.signed),merkle_roots:roots},
  body:{participants:proofs.map(p=>({address:p.owner,pubkey:p.pk,vrf_output:p.output,vrf_proof:p.proof,seed:p.seed,seed_ref:{masterchain_seqno:p.seq,root_hash:p.blockHash},luck_level_milli:p.luckMilli,stake_at_admission:p.deposit,protocol_fee:p.fee,minimum_stake:p.minimum,admission_query:p.query,deposit_ref:{type:'vault-existing-stake',registry:registry.toRawString(),query_id:p.query,registration_lt:p.admissionLt},attempt:p.attempt})),candidate_order:[...g.queue.values()].map(c=>keyAddr(c.beginParse().loadUintBig(256)).toRawString()),winner_index:g.cursor},
  evidence:{verified_boc:r.verified.toBoc().toString('base64'),queue_boc:queue.toBoc().toString('base64'),pool_boc:pool.toBoc().toString('base64'),authorization_boc:g.authorization.toBoc().toString('base64'),roots_boc:rootCell.toBoc().toString('base64'),attempt_code_boc:art.attempt.codeBoc},
  proofs
 };
 verifyPof(archive,archive.published);return archive;
}
const require=(ok,msg)=>{if(!ok)throw Error(msg);};
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function verifyPof(a,expected){
 const h=a.header,b=a.body,e=a.evidence;
 require(a.schema==='PoF_Block'&&a.network==='testnet'&&h.magic==='0x504F46'&&h.version===1&&h.chain_id==='testnet'&&a.round===h.slot_id&&a.index===h.block_index,'Invalid PoF schema');
 require(/^[a-f0-9]{64}$/.test(expected)&&a.published===expected,'Chain anchor mismatch');
 const registry=Address.parse(a.registry),round={id:a.round,checkpoint:h.seed_ref.masterchain_seqno,root:big(h.seed),verified:Cell.fromBase64(e.verified_boc)};
 const seed=allocationSeed(round);require(seed.toString('hex')===h.shuffle_seed,'Wrong shuffle seed');
 const all=dict256(round.verified),assigned=groupMembers(seed,[...all.keys()].map(k=>keyAddr(k).toRawString()));
 const queue=Cell.fromBase64(e.queue_boc),pool=Cell.fromBase64(e.pool_boc),people=dict256(pool),ordered=dict16(queue);
 require(assigned[a.index]&&people.size===assigned[a.index].length&&ordered.size===people.size&&h.participants_count===people.size,'Wrong group size');
 const members=[],proofs=[];
 for(const [k,c] of people){
  const p=c.beginParse(),luckMilli=p.loadUint(16)-1000,beta=p.loadRef(),owner=keyAddr(k);p.endParse();
  require(all.get(k)?.equals(beta)&&assigned[a.index].includes(owner.toRawString()),'Wrong accepted membership');
  const v=readEvidence(beta);require(h.round_id===v.ordinal,"Invalid round number");const alpha=beginCell().storeUint(0x474c4331,32).storeAddress(owner).storeUint(a.round,32).storeUint(v.seq,32).storeBuffer(byte(v.blockHash,32)).storeBuffer(byte(v.pk,32)).endCell().hash();
  require(alpha.toString('hex')===v.seed&&vrfVerify(byte(v.pk,32),alpha,byte(v.proof,80),byte(v.output,64)),'VRF proof rejected');
  const art={attempt:{codeBoc:e.attempt_code_boc,codeHash:Cell.fromBase64(e.attempt_code_boc).hash().toString('hex')}};
  const attempt=contractAddress(0,attemptInit(art,registry,owner,a.round,v.seq,big(v.pk))).toRawString();
  require(attempt==="0:"+v.attemptKey,"Wrong attempt address");
  members.push({wallet:owner.toRawString(),output:byte(v.output,64),luckMilli});proofs.push({owner:owner.toRawString(),attempt,luckMilli,...v});
 }
 proofs.sort((a,b)=>a.output.localeCompare(b.output)||a.owner.localeCompare(b.owner));
 require(same(proofs,a.proofs),'VRF proof rejected: archive packet differs from accepted evidence');
 const rows=proofs.map(p=>({address:p.owner,pubkey:p.pk,vrf_output:p.output,vrf_proof:p.proof,seed:p.seed,seed_ref:{masterchain_seqno:p.seq,root_hash:p.blockHash},luck_level_milli:p.luckMilli,stake_at_admission:p.deposit,protocol_fee:p.fee,minimum_stake:p.minimum,admission_query:p.query,deposit_ref:{type:'vault-existing-stake',registry:registry.toRawString(),query_id:p.query,registration_lt:p.admissionLt},attempt:p.attempt}));
 require(same(rows,b.participants),'Body participants mismatch');
 const order=Array.from({length:ordered.size},(_,i)=>keyAddr(ordered.get(i).beginParse().loadUintBig(256)).toRawString());
 require(same(order,candidateOrder(seed,a.index,members))&&same(order,b.candidate_order),'Wrong candidate order');
 require(Number.isInteger(b.winner_index)&&b.winner_index>=0&&b.winner_index<order.length&&order[b.winner_index]===h.producer,'Wrong winner');
 const roots=pofMerkle(proofs),rc=rootsCell(roots);
 require(same(roots,h.merkle_roots)&&rc.equals(Cell.fromBase64(e.roots_boc)),'Merkle mismatch');
 const manifest=manifestCell(registry,a.round,a.index,big(h.round_base),big(Address.parse(h.producer).hash.toString('hex')),queue,pool,seed,rc,h.signing_epoch,h.signing_window);
 require(manifest.hash().toString('hex')===h.signed_manifest&&manifest.refs[0].hash().toString('hex')===h.body_hash,'Body hash mismatch');
 const auth=Cell.fromBase64(e.authorization_boc),s=auth.beginParse(),signedAt=s.loadUint(32),publishedAt=s.loadUint(32),sig=s.loadRef().beginParse().loadBuffer(64);s.endParse();
 require(h.signed_at===signedAt&&h.timestamp===publishedAt&&publishedAt>=signedAt&&h.producer_sig===sig.toString('hex'),'Authorization mismatch');
 require(ed25519.verify(sig,manifest.hash(),byte(proofs.find(p=>p.owner===h.producer).pk,32),{zip215:false}),'Invalid producer signature');
 require(h.reward==='10000000000'&&h.burned==='0'&&h.unit==='nanoGLC'&&h.total_deposit===proofs.reduce((n,p)=>n+BigInt(p.deposit),0n).toString()&&h.fees===proofs.reduce((n,p)=>n+BigInt(p.fee),0n).toString(),'Economics mismatch');
 const published=publicationHash(big(h.prev_block_hash),big(h.signed_manifest),auth).toString('hex');
 require(published===expected,'Chain anchor mismatch');
 // Epoch and window are committed by the signed manifest.
 require(Number.isSafeInteger(h.signing_epoch)&&h.signing_window===120&&signedAt>=h.signing_epoch+b.winner_index*h.signing_window&&signedAt<h.signing_epoch+(b.winner_index+1)*h.signing_window,'Invalid signing window');
 return {published,winner:h.producer,participantCount:people.size,roots,signature:true};
}
export {verifyPof};
