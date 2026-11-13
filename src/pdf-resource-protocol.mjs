import {realpath,stat} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {isUnder} from './library-files.mjs';

// PDF.js only fetches these bundled CMaps and standard fonts. This protocol is
// not a general-purpose reader for the dependency directory.
const resourcePath=/^\/(cmaps\/[A-Za-z0-9_-]+\.bcmap|standard_fonts\/[A-Za-z0-9_-]+\.(?:ttf|pfb))$/;
const cors={'Access-Control-Allow-Origin':'null'};
export function createPdfResourceHandler(base,fetchFile) {
  return async request=>{
    if(request.method!=='GET')return new Response('method not allowed',{status:405,headers:{...cors,Allow:'GET'}});
    let match;
    try {
      const url=new URL(request.url);
      if(url.protocol!=='pdfres:'||url.hostname!=='local'||url.username||url.password||url.port||url.search||url.hash)
        return new Response('forbidden',{status:403,headers:cors});
      match=resourcePath.exec(decodeURIComponent(url.pathname));
      if(!match)return new Response('forbidden',{status:403,headers:cors});
    }catch{return new Response('invalid resource URL',{status:400,headers:cors});}
    try {
      const root=await realpath(base),[category,name]=match[1].split('/');
      const directory=join(root,category),file=await realpath(join(directory,name));
      // Check the category, not a string prefix or only the package root:
      // sibling directories and links outside this resource category fail.
      if(!isUnder(directory,file))return new Response('forbidden',{status:403,headers:cors});
      if(!(await stat(file)).isFile())return new Response('not found',{status:404,headers:cors});
      const response=await fetchFile(pathToFileURL(file).href),headers=new Headers(response.headers);
      headers.set('Access-Control-Allow-Origin','null');
      return new Response(response.body,{status:response.status,statusText:response.statusText,headers});
    }catch(error){
      const status=['ENOENT','ENOTDIR'].includes(error.code)?404:['EACCES','EPERM','ELOOP'].includes(error.code)?403:500;
      // Do not disclose installation paths or operating-system error details.
      return new Response(status===404?'not found':status===403?'forbidden':'resource unavailable',{status,headers:cors});
    }
  };
}
