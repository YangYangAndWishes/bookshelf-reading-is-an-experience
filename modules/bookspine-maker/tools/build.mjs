import {build} from 'esbuild';
import {mkdir,readFile,writeFile,readdir,copyFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join,dirname} from 'node:path';
const root=fileURLToPath(new URL('..',import.meta.url));
const target=resolve(root,process.argv[2]||'out');
async function copyTree(from,to){
  await mkdir(to,{recursive:true});
  for(const entry of await readdir(from,{withFileTypes:true})){
    if(entry.isSymbolicLink())throw Error('Unexpected source link');
    if(entry.isDirectory())await copyTree(join(from,entry.name),join(to,entry.name));
    else await copyFile(join(from,entry.name),join(to,entry.name));
  }
}
for(const folder of ['main','preload'])await copyTree(join(root,'src',folder),join(target,folder));
const result=await build({absWorkingDir:root,tsconfig:'tsconfig.web.json',entryPoints:['src/renderer/src/main.tsx'],bundle:true,write:false,format:'esm',platform:'browser',target:'chrome156',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'},outfile:'out/renderer/assets/index-CGKiILBP.js',external:['./compose/project-document.mjs'],legalComments:'inline',minify:false,charset:'utf8'});
for(const output of result.outputFiles){
  const css=output.path.endsWith('.css');
  const path=join(target,'renderer/assets',css?'index-CtmJEQhJ.css':'index-CGKiILBP.js');
  await mkdir(dirname(path),{recursive:true});
  const contents=css?output.text:output.text.replaceAll('"./compose/project-document.mjs"','"./project-document.mjs"');
  await writeFile(path,contents);
}
await copyFile(join(root,'src/renderer/src/modules/compose/project-document.mjs'),join(target,'renderer/assets/project-document.mjs'));
const html=(await readFile(join(root,'src/renderer/index.html'),'utf8'))
  .replace('<script type="module" src="/src/main.tsx"></script>','<script type="module" src="./assets/index-CGKiILBP.js"></script>\n    <link rel="stylesheet" href="./assets/index-CtmJEQhJ.css">');
await writeFile(join(target,'renderer/index.html'),html);
console.log('Editor built from maintained main/preload JavaScript and renderer TypeScript: '+target);
