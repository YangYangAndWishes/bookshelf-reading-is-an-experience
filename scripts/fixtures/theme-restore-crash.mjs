import {readFile,mkdir,rm} from 'node:fs/promises';
import {join,relative,resolve,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ThemeStore} from '../../src/themes.mjs';
import {createLibraryTransactions,commitLibraryFiles} from '../../src/library-transaction.mjs';
import {writeAtomic} from '../../src/atomic-file.mjs';
const [root,id,phase]=process.argv.slice(2),project=fileURLToPath(new URL('../..',import.meta.url));
const rel=relative(project,resolve(root));if(isAbsolute(rel)||!rel.startsWith('.smoke-theme-corruption-'))throw Error('Unsafe recovery fixture path');
let state={};const store=new ThemeStore(join(root,'themes'));
const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;},commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,remove:rm,
  async write(file,bytes){
    await writeAtomic(file,bytes);
    if(phase==='archive'&&file.includes('damaged-')||phase==='config'&&file===join(root,'themes',id,'theme.json')||phase==='applied'&&file===store.appliedPath(id)||phase==='committed'&&file.endsWith('manifest.json')&&JSON.parse(bytes).state==='committed')process.exit(95);
  },
}})});
await tx.run(()=>store.restore(id));throw Error('Recovery crash checkpoint not reached');
