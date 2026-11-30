import {readFile} from 'node:fs/promises';
import {verifyArchive} from '../server/stage2-archive.mjs';
const [file,hash]=process.argv.slice(2);
if(!file||!(/^[a-f0-9]{64}$/.test(hash||'')))throw Error('Usage: verify-stage2-block.mjs FILE EXPECTED_ONCHAIN_HASH_HEX');
console.log(verifyArchive(JSON.parse(await readFile(file,'utf8')),hash));
