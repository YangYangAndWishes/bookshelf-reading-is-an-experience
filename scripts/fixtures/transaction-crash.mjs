import {readFile,mkdir,rm} from 'node:fs/promises';
import {join,resolve,relative} from 'node:path';
import {writeAtomic} from '../../src/atomic-file.mjs';
import {commitLibraryFiles} from '../../src/library-transaction.mjs';
const [root,phase]=process.argv.slice(2),project=resolve(new URL('../..',import.meta.url).pathname.replace(/^\/([A-Za-z]:)/,'$1'));
if(!relative(project,resolve(root)).startsWith('.smoke-transaction-'))throw Error('Unsafe crash fixture path');
const changes=new Map([
  [join(root,'bookshelf-shelf.json'),{bytes:Buffer.from('{"spines":[{"path":"new.txt"}]}'),options:{}}],
  [join(root,'spine','new.png'),{bytes:Buffer.from('new pixels'),options:{}}],
  [join(root,'bookshelf-layers','old.json'),{bytes:null,options:{}}],
]);
let targets=0;
const check=file=>{
  if(!file.includes('.bookshelf-transaction')){targets++;if(phase==='target-'+targets)process.exit(91);}
};
await commitLibraryFiles(root,changes,{io:{read:readFile,mkdir,
  async write(file,bytes){await writeAtomic(file,bytes);if(file.endsWith('manifest.json')){const record=JSON.parse(bytes);if(phase===record.state)process.exit(91);}check(file);},
  async remove(file,options){await rm(file,options);check(file);},
}});
