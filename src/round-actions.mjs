// A canonical member with the exact committed public key and active Vault admission
// proves admission without waiting for an independent wallet history indexer.
export function admissionConfirmed(intent,s,owner,vault){
 return !!intent&&!!s&&(!s.stale||s.profileFresh===true&&s.roundFresh===true)&&s.owner===owner&&s.vault===vault&&
 s.round?.id===intent.round&&s.profile?.active===intent.round&&
 s.member?.pk===intent.pk&&intent.pk!=='0';
}
export function actionBlockReason({owner,busy,pending,journalError,journalOwner,s,vault,seenAt,now,networkErr,scope}){
 if(!owner)return 'wallet';
 if(busy)return 'busy';
 if(journalError||journalOwner!==owner)return 'journal';
 if(pending)return 'pending';
 if(!s||s.owner!==owner||s.vault!==vault)return 'state';
 if(scope==='round'||scope==='vrf'){
  const at=s.roundSnapshotAt,age=now*1000-at;
  if(!s.roundFresh||!s.round||s.round.id!==s.chain?.authorized||s.round.id<=s.chain.finalized||!Number.isFinite(age)||age< -2000||age>=30000)return 'freshness';
   if(scope==='vrf'){
   const attemptAge=now*1000-s.attemptSnapshotAt;
   if(!s.attemptFresh||!Number.isFinite(attemptAge)||attemptAge< -2000||attemptAge>=30000)return 'freshness';
  }
 }else if(networkErr||s.stale||!seenAt||now*1000-seenAt>=30000)return 'freshness';
 return '';
}
export function vrfBlockReason({base,r,m,a,now,keyStatus}){
 if(!r||!m||!a||!a.deployed||a.stage!==2||m.accepted)return 'stage';
 if(r.phase!==0||now>=r.end)return 'deadline';
 if(keyStatus)return keyStatus;
 return base;
}

// Signed group must be the exact manifest and signer from the current journal.
export function signatureConfirmed(intent,s,owner,vault,ownerKey){
 return !!intent&&!!s&&(s.roundFresh===true||(!s.stale&&s.roundFresh===undefined))&&s.owner===owner&&s.vault===vault&&
 s.round?.id===intent.round&&s.round.address===intent.target&&
 s.group?.index===intent.group&&s.group.status===2&&
 s.group.winner===ownerKey&&s.group.signed===intent.manifest;
}

// Effective signing slot from the fixed on-chain schedule. No Keeper delay
// extends a deadline. The contract applies the same catch-up when signing.
export function signingSlot(g,timeout,now){
 if(!g||g.status!==1||!Number.isSafeInteger(timeout)||timeout<=0)return g;
 const skipped=Math.max(0,Math.floor((now-g.deadline)/timeout)+1);
 if(!skipped)return g;
 const cursor=g.cursor+skipped;
 if(cursor>=g.order.length)return {...g,status:3,cursor:g.order.length,deadline:0,expiredAwaitingSettlement:true,expected:'0'};
 const expected=g.expectedByCursor?.[cursor];
 if(!expected)return {...g,awaitingSlot:true,expected:'0'};
 return {...g,cursor,deadline:g.deadline+skipped*timeout,expected};
}
