import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,dirname,join,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {THEME_RESOURCE_POLICY} from '../../renderer/js/theme-resource-limits.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const args=process.argv.slice(2);
if(args.length!==2||args[0]!=='--project'){
  console.error('Maintainer usage: node tools/sync-runtime.mjs --project <application-source-directory>');
  process.exitCode=1;
}else{
  const project=resolve(args[1]),target=join(root,'tools/runtime'),seen=new Set(),external=new Set(),files=[];
  const digest=b=>createHash('sha256').update(b).digest('hex');
  async function visit(file){
    file=resolve(file);const rel=relative(project,file);
    if(!rel||isAbsolute(rel)||rel==='..'||rel.startsWith('..'+(process.platform==='win32'?'\\':'/')))throw Error('Runtime dependency escapes source project');
    if(seen.has(file))return;seen.add(file);
    const bytes=await readFile(file),text=bytes.toString('utf8'),portable=rel.replaceAll('\\','/');
    await mkdir(dirname(join(target,rel)),{recursive:true});await copyFile(file,join(target,rel));
    files.push({path:portable,sha256:digest(bytes)});
    const imports=[...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\bnew\s+URL\(\s*)['"]([^'"]+)['"]/g)].map(m=>m[1]);
    for(const spec of imports){
      // The shared dispatcher also has host-only book/Markdown tasks. The
      // standalone theme fixture only dispatches theme-image/theme-archive;
      // do not pull the host's Markdown/XML service into its dependency set.
      if(portable==='src/parse-tasks.mjs'&&spec==='./services/markdown-cover.mjs')continue;
      if(spec.startsWith('.'))await visit(resolve(dirname(file),spec));else if(!spec.startsWith('node:'))external.add(spec);
    }
  }
  await visit(join(project,'src/themes.mjs'));
  const app=JSON.parse(await readFile(join(project,'package.json'),'utf8')),pkg=JSON.parse(await readFile(join(root,'package.json'),'utf8'));
  const lock=JSON.parse(await readFile(join(project,'package-lock.json'),'utf8')),packages={'':{name:pkg.name,version:pkg.version,dependencies:pkg.dependencies,engines:pkg.engines}};
  for(const [path,entry] of Object.entries(lock.packages))if(path==='node_modules/adm-zip'||path.startsWith('node_modules/@napi-rs/canvas'))packages[path]=entry;
  for(const [name,version] of Object.entries(pkg.dependencies))if(packages['node_modules/'+name]?.version!==version)throw Error('Pinned dependency does not match application lock: '+name);
  for(const name of external)if(!(name in pkg.dependencies))throw Error('Undeclared runtime package: '+name);
  const core=packages['node_modules/@napi-rs/canvas'];for(const name of Object.keys(core.optionalDependencies||{}))if(!packages['node_modules/'+name])throw Error('Missing platform lock entry: '+name);
  await writeFile(join(root,'package-lock.json'),JSON.stringify({name:pkg.name,version:pkg.version,lockfileVersion:3,requires:true,packages},null,2)+'\n');
  const compatibility=JSON.parse(await readFile(join(root,'compatibility.json'),'utf8'));
  await writeFile(join(root,'compatibility.json'),JSON.stringify({...compatibility,toolkitVersion:pkg.version,application:{name:app.name,version:app.version},resourcePolicy:THEME_RESOURCE_POLICY,runtime:{entry:'src/themes.mjs',files:files.sort((a,b)=>a.path.localeCompare(b.path)),dependencies:pkg.dependencies}},null,2)+'\n');
  console.log(JSON.stringify({runtimeFiles:files.length,externalPackages:[...external].sort(),themeFormatVersion:1}));
}
