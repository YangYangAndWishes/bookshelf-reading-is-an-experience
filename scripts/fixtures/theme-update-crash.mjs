import {readFile,mkdir,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createCanvas} from '@napi-rs/canvas';
import {ThemeStore} from '../../src/themes.mjs';
import {writeAtomic} from '../../src/atomic-file.mjs';
import {createLibraryTransactions,commitLibraryFiles} from '../../src/library-transaction.mjs';
const [root,id,phase]=process.argv.slice(2),project=fileURLToPath(new URL('../..',import.meta.url));
const rel=relative(project,resolve(root));
if(isAbsolute(rel)||!rel.startsWith('.smoke-transaction-'))throw Error('Unsafe theme fixture path');
const store=new ThemeStore(join(root,'themes')),canvas=createCanvas(2,2);
canvas.getContext('2d').fillStyle='#ff0000';canvas.getContext('2d').fillRect(0,0,2,2);
let state={};
const tx=createLibraryTransactions({root:()=>root,capture:()=>state,install:value=>{state=value;},
  commit:(root,files)=>commitLibraryFiles(root,files,{io:{read:readFile,mkdir,
    async write(file,bytes){await writeAtomic(file,bytes);if(phase==='committed'&&file.endsWith('manifest.json')&&JSON.parse(bytes).state==='committed')process.exit(94);},
    async remove(file,options){await rm(file,options);if(phase==='removed'&&file.endsWith('.png'))process.exit(94);},
  }}),
});
await tx.run(async()=>{
  const theme=await store.view(id);
  theme.spines.B01={image:canvas.toDataURL()};
  await store.save(theme);
  await store.setPreferences({activeId:id}); // Save + apply is the resource cleanup boundary.
});
throw Error('Theme crash checkpoint not reached');
