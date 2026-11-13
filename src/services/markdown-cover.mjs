import {open,realpath,lstat,readlink,stat} from 'node:fs/promises';
import {resolve,relative,isAbsolute,dirname,join,extname} from 'node:path';
import {loadImage} from '@napi-rs/canvas';
import {XMLParser,XMLValidator} from 'fast-xml-parser';

export const MD_COVER_BYTES=8*1024*1024; // Existing Markdown cover budget.
const extensions=new Set(['.png','.jpg','.jpeg','.gif','.webp','.bmp','.svg']);
const inside=(root,file)=>{const rel=relative(root,file);return rel!==''&&!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..\\')&&!rel.startsWith('../');};
const forbiddenPath=value=>{
  const path=value.replaceAll('\\','/');
  return path.startsWith('//')||/^[a-z][a-z\d+.-]*:/i.test(path)&&!(/^[a-z]:\//i.test(path))||
    /:/.test(path.replace(/^[a-z]:/i,''))||path.split('/').some(part=>/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part))||path.includes('\0');
};
export async function automaticCoverPath(baseDir,target) {
  if(typeof target!=='string')throw Error('封面路径无效');
  target=decodeURIComponent(target);
  if(forbiddenPath(target)||forbiddenPath(baseDir))throw Error('封面需要用户选择授权');
  const root=await realpath(baseDir);if(forbiddenPath(root))throw Error('封面需要用户选择授权');
  let candidate=resolve(root,target);const visited=new Set();
  // Inspect links before following them, including Windows junctions. Never
  // query a link's external/network destination just to decide it is outside.
  for(;;){
    if(!inside(root,candidate)||visited.has(candidate))throw Error('封面超出书籍目录或存在循环链接');
    visited.add(candidate);
    const parts=relative(root,candidate).split(/[\\/]/);let current=root,changed=false;
    for(let i=0;i<parts.length;i++){
      current=join(current,parts[i]);const info=await lstat(current);
      if(info.isSymbolicLink()){
        const link=await readlink(current);if(forbiddenPath(link))throw Error('封面链接需要用户授权');
        const destination=resolve(dirname(current),link);
        if(!inside(root,destination)&&destination!==root)throw Error('封面链接超出书籍目录');
        candidate=resolve(destination,...parts.slice(i+1));changed=true;break;
      }
    }
    if(!changed)break;
  }
  const canonical=await realpath(candidate);
  if(forbiddenPath(canonical)||!inside(root,canonical))throw Error('封面超出书籍目录');
  return {file:canonical,root};
}
function svgSafe(bytes) {
  const text=bytes.toString('utf8');
  if(/<!DOCTYPE|<!ENTITY/i.test(text)||XMLValidator.validate(text)!==true)throw Error('SVG 封面格式无效或引用了外部内容');
  const xml=new XMLParser({ignoreAttributes:false,processEntities:false}).parse(text);
  if(!xml.svg)throw Error('封面不是 SVG 图片');
  const allowed=value=>/^#/.test(value)||/^data:image\/(?:png|jpeg|gif|webp|bmp);base64,[a-z\d+/=\s]+$/i.test(value);
  const visit=(node,key='')=>{
    if(/^(?:script|foreignObject)$/i.test(key))throw Error('SVG 封面包含非图片内容');
    if(node&&typeof node==='object'){for(const [name,value]of Object.entries(node))visit(value,name);return;}
    if(typeof node!=='string')return;
    if((/@_(?:.*:)?href$/i.test(key)&&!allowed(node.trim()))||key==='@_xml:base'||/^@_on/i.test(key))throw Error('SVG 封面引用了外部内容');
    const css=node.replace(/\\([a-f\d]{1,6})\s?/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/\\(.)/g,'$1');
    if(/@import/i.test(css))throw Error('SVG 封面引用了外部内容');
    for(const match of css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/gi))if(!allowed(match[2].trim()))throw Error('SVG 封面引用了外部内容');
  };visit(xml);
}
async function imageMime(bytes) {
  let mime;
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))mime='image/png';
  else if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)mime='image/jpeg';
  else if(/^GIF8[79]a$/.test(bytes.subarray(0,6).toString()))mime='image/gif';
  else if(bytes.subarray(0,4).toString()==='RIFF'&&bytes.subarray(8,12).toString()==='WEBP')mime='image/webp';
  else if(bytes.subarray(0,2).toString()==='BM')mime='image/bmp';
  else {svgSafe(bytes);mime='image/svg+xml';}
  const image=await loadImage(bytes);if(!image.width||!image.height)throw Error('封面图片无法解码');
  return mime;
}
export async function readMarkdownCover(file,{root}={}) {
  if(!extensions.has(extname(file).toLowerCase()))throw Error('封面需为 PNG、JPG、GIF、WebP、BMP 或 SVG 图片');
  if(file.replaceAll('\\','/').startsWith('//?/')||file.replaceAll('\\','/').startsWith('//./'))throw Error('不支持设备路径');
  const handle=await open(file,'r');
  try {
    const info=await handle.stat();
    if(!info.isFile()||info.size<=0||info.size>MD_COVER_BYTES)throw Error('Markdown 封面需为不超过 8 MiB 的图片');
    const canonical=await realpath(file),current=await stat(canonical);
    if(root&&(forbiddenPath(canonical)||!inside(root,canonical))||info.dev!==current.dev||info.ino!==current.ino)throw Error('封面文件已变化，请重试');
    // Read at most the preflight size plus one byte, even if a file grows.
    const bytes=Buffer.alloc(info.size+1);let length=0;
    while(length<bytes.length){const {bytesRead}=await handle.read(bytes,length,bytes.length-length,length);if(!bytesRead)break;length+=bytesRead;}
    if(length!==info.size||(await handle.stat()).size!==info.size)throw Error('封面文件已变化，请重试');
    const data=bytes.subarray(0,length),mime=await imageMime(data);
    return `data:${mime};base64,${data.toString('base64')}`;
  }finally{await handle.close();}
}
export async function automaticMarkdownCover(baseDir,target) {
  try{const location=await automaticCoverPath(baseDir,target);return await readMarkdownCover(location.file,location);}catch{return null;}
}
