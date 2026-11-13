import {realpath,stat} from 'node:fs/promises';
import {basename,join,extname} from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {isUnder} from './library-files.mjs';
const valid=name=>typeof name==='string'&&name===basename(name)&&!/[\\/:\0]/.test(name)&&/\.(png|jpe?g|gif|webp)$/i.test(name);
export function spineResourceURL(name,info){
  if(!valid(name)||!info?.isFile())return null;
  const revision=info.revision||createHash('sha256').update([info.size,info.mtimeMs,info.ctimeMs,info.ino].join(':')).digest('hex');
  return `spineasset://local/${encodeURIComponent(name)}?v=${revision}`;
}
export function createSpineResourceHandler({root,allowed,fetchFile}){
  return async request=>{
    const headers={'Access-Control-Allow-Origin':'null','Cache-Control':'no-cache'};
    if(request.method!=='GET')return new Response('method not allowed',{status:405,headers});
    try{
      const url=new URL(request.url),name=decodeURIComponent(url.pathname.slice(1));
      if(url.protocol!=='spineasset:'||url.host!=='local'||url.username||url.password||url.hash||!/^\?v=[a-f0-9]{64}$/.test(url.search)||!valid(name)||!allowed().has(name))return new Response('forbidden',{status:403,headers});
      const directory=await realpath(root()),file=await realpath(join(directory,name));
      if(!isUnder(directory,file))return new Response('forbidden',{status:403,headers});
      if(!(await stat(file)).isFile())return new Response('not found',{status:404,headers});
      // No application byte cache or base64 copies: Electron streams the original
      // file, while the renderer retains unchanged image elements between edits.
      const response=await fetchFile(pathToFileURL(file).href),merged=new Headers(response.headers);
      for(const [key,value]of Object.entries(headers))merged.set(key,value);
      const mime={'.png':'image/png','.jpg':'image/jpeg','.jpeg':'image/jpeg','.gif':'image/gif','.webp':'image/webp'};
      merged.set('Content-Type',mime[extname(name).toLowerCase()]);
      return new Response(response.body,{status:response.status,headers:merged});
    }catch(error){return new Response('resource unavailable',{status:['ENOENT','ENOTDIR'].includes(error.code)?404:403,headers});}
  };
}
