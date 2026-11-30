import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nextAction} from '../server/stage2-keeper.mjs';
import {Address} from '@ton/core';

test('empty slots never cause automatic creation or a wallet spend',async()=>{
  const vault=new Address(0,Buffer.alloc(32,1));
  const art={vault:{codeHash:'test'}};
  let n=0;
  const rpc={get:async(a,name)=>{n++;assert.equal(name,'get_chain');return {readNumber:()=>0,readBigNumber:()=>0n}}};
  for(let i=0;i<8;i++)assert.equal(await nextAction(rpc,art,vault,1800000000+i*300),null);
  assert.equal(n,8);
});
