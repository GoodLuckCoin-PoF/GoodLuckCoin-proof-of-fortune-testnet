import {test} from 'node:test';
import assert from 'node:assert/strict';
import {merkleRoots} from './stage25-merkle.mjs';
import {createHash} from 'node:crypto';
const leaf=(i)=>({owner:'0:'+i.toString(16).padStart(64,'0'),output:i.toString(16).padStart(128,'0'),proof:i.toString(16).padStart(160,'0')});
test('deterministic Merkle roots for all members; order and domain separation',()=>{
 const p=[leaf(1),leaf(2),leaf(3)],a=merkleRoots(p);
 assert.deepEqual(merkleRoots([...p].reverse()),a);
 assert.equal(new Set(Object.values(a)).size,3);
 const b=structuredClone(p);b[1].proof='f'.repeat(160);const d=merkleRoots(b);
 assert.equal(d.participants,a.participants);assert.equal(d.outputs,a.outputs);assert.notEqual(d.proofs,a.proofs);
 b[1].output='f'.repeat(128);assert.notEqual(merkleRoots(b).outputs,a.outputs);
 assert.throws(()=>merkleRoots([p[0],p[0]]),/Duplicate/);
 assert.throws(()=>merkleRoots([]),/count/);
 const single=merkleRoots([p[0]]);
 assert.equal(single.participants,createHash('sha256').update(Buffer.concat([Buffer.from('GLC-MERKLE-V1'),Buffer.from([0,1]),Buffer.from(p[0].owner.slice(2),'hex')])).digest('hex'));
});
