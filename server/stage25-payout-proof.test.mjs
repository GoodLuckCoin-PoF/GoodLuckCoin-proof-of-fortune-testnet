import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Address,beginCell} from '@ton/core';
import {deliveredPayout} from './stage25-payout-proof.mjs';
const addr=n=>new Address(0,Buffer.alloc(32,n));
test('payout evidence requires exact source, destination, query, amount, originating vault and successful execution',()=>{
 const wallet=addr(1),source=addr(2),vault=addr(3),query=4n,amount=10_000_000_000n;
 const args={wallet,source,vault,query,amount};
 const tx={address:BigInt('0x'+wallet.hash.toString('hex')),description:{type:'generic',aborted:false,computePhase:{type:'vm',success:true},actionPhase:{success:true}},inMessage:{info:{type:'internal',src:source,dest:wallet,bounced:false},body:beginCell().storeUint(0x178d4519,32).storeUint(query,64).storeCoins(amount).storeAddress(vault).endCell()}};
 assert.equal(deliveredPayout(tx,args),true);
 for(const change of [{wallet:addr(4)},{source:addr(4)},{vault:addr(4)},{query:5n},{amount:1n}])assert.equal(deliveredPayout(tx,{...args,...change}),false);
 assert.equal(deliveredPayout({...tx,description:{...tx.description,aborted:true}},args),false);
 assert.equal(deliveredPayout({...tx,inMessage:{...tx.inMessage,info:{...tx.inMessage.info,bounced:true}}},args),false);
});
