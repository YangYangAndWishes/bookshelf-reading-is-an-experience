import { createHash, randomUUID } from 'node:crypto';
import { join, basename, normalize, extname } from 'node:path';
import { readFile, mkdir, readdir } from 'node:fs/promises';

export function createReaderData(root,writeAtomic) {
  const settingsFile=join(root,'settings.json'),excerptRoot=join(root,'excerpts');
  let tail=Promise.resolve();
  const run=action=>{const next=tail.catch(()=>{}).then(action);tail=next;return next;};
  async function json(file,fallback) {
    try{return JSON.parse(await readFile(file,'utf8'));}
    catch(error){if(error.code==='ENOENT')return fallback;throw error;}
  }
  const settings=()=>json(settingsFile,{});
  const saveSettings=async patch=>{const next={...await settings(),...patch};await writeAtomic(settingsFile,JSON.stringify(next,null,2));return next;};
  const annotationFile=book=>{
    const path=normalize(book.path||book.id),key=process.platform==='win32'?path.toLowerCase():path;
    return join(root,'annotations',`${createHash('sha256').update(key).digest('hex')}.json`);
  };
  async function annotations(book) {
    return json(annotationFile(book),{bookmarks:book.bookmarks||[],highlights:book.highlights||[],annoColor:book.annoColor||'#faead3'});
  }
  async function saveAnnotations(book,patch) {
    const value=await annotations(book);
    if(Array.isArray(patch?.bookmarks))value.bookmarks=patch.bookmarks;
    if(Array.isArray(patch?.highlights))value.highlights=patch.highlights;
    if(/^#[a-f\d]{6}$/i.test(patch?.annoColor||''))value.annoColor=patch.annoColor;
    if(JSON.stringify(value).length>16*1024*1024)throw new Error('本书标注数据过大');
    await writeAtomic(annotationFile(book),JSON.stringify(value));return value;
  }
  // Preserve the original excerpt format and selection/append behavior, while
  // directing every write into this optional module's own user-data directory.
  const stamp=()=>{const d=new Date(),p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;};
  const safeName=name=>String(name||'').trim().replace(/[\\/:*?"<>|]/g,'_').replace(/\.+$/,'').slice(0,60)||`摘抄-${stamp()}`;
  async function excerptsState() {
    await mkdir(excerptRoot,{recursive:true});
    const list=(await readdir(excerptRoot,{withFileTypes:true})).filter(entry=>entry.isFile()&&extname(entry.name).toLowerCase()==='.md').map(entry=>({name:entry.name.replace(/\.md$/i,''),path:join(excerptRoot,entry.name)})).sort((a,b)=>a.name.localeCompare(b.name,'zh-Hans-CN'));
    const current=(await settings()).currentExcerpt;
    return {dir:excerptRoot,list,current:list.some(entry=>entry.path===current)?current:list[0]?.path||null};
  }
  async function createExcerpt(name) {
    await mkdir(excerptRoot,{recursive:true});const safe=safeName(name),path=join(excerptRoot,`${safe}.md`);
    try{await readFile(path);}catch(error){if(error.code!=='ENOENT')throw error;await writeAtomic(path,`# ${safe}\n`);}
    await mkdir(join(excerptRoot,safe),{recursive:true});await saveSettings({currentExcerpt:path});return {name:safe,path};
  }
  async function selectExcerpt(path) {
    if((await excerptsState()).list.some(entry=>entry.path===path))await saveSettings({currentExcerpt:path});
    return excerptsState();
  }
  async function appendExcerpt(text) {
    let {current:path}=await excerptsState();if(!path)({path}=await createExcerpt(`摘抄-${stamp()}`));
    const body=await readFile(path,'utf8');await writeAtomic(path,`${body}${body&&!body.endsWith('\n')?'\n':''}${body?'\n':''}${text}\n\n`);
    return {path,name:basename(path,'.md')};
  }
  async function saveExcerptImage(dataUrl) {
    const match=/^data:image\/(png|jpeg|webp|gif);base64,([\w+/=\r\n]+)$/.exec(String(dataUrl||''));
    if(!match||dataUrl.length>40*1024*1024)throw new Error('摘抄图片无效');
    let {current:path}=await excerptsState();if(!path)({path}=await createExcerpt(`摘抄-${stamp()}`));
    const name=basename(path,'.md'),dir=join(excerptRoot,name),file=`${stamp()}-${randomUUID().slice(0,8)}.${match[1]==='jpeg'?'jpg':match[1]}`;
    await writeAtomic(join(dir,file),Buffer.from(match[2],'base64'));const rel=`${name}/${file}`;
    await appendExcerpt(`![摘抄图片](${encodeURI(rel)})`);return {file,rel,dir,name};
  }
  return {run,settings,saveSettings,annotations,saveAnnotations,excerptsState,createExcerpt,selectExcerpt,appendExcerpt,saveExcerptImage,flush:()=>tail.catch(()=>{})};
}
