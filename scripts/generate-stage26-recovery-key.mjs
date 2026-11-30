import {randomBytes} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {keyPairFromSeed} from '@ton/crypto';
if(process.env.GLC_STAGE2_NETWORK!=='testnet')throw Error('Testnet only');
const path=process.argv[2];
if(!path?.startsWith('/var/lib/glc-stage26-keeper/')||!/^\/var\/lib\/glc-stage26-keeper\/[a-zA-Z0-9._-]+\.seed$/.test(path))throw Error('Choose a new seed filename in operator directory');
const seed=randomBytes(32);
writeFileSync(path,seed.toString('hex')+'\n',{flag:'wx',mode:0o600});
console.log(keyPairFromSeed(seed).publicKey.toString('hex'));seed.fill(0);
