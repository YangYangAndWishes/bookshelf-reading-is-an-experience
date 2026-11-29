import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {readerFontPlugin} from './build-pdf.mjs';
import {getDocument,VerbosityLevel,OPS} from 'pdfjs-dist/legacy/build/pdf.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const worker=await build({entryPoints:[join(root,'node_modules/pdfjs-dist/build/pdf.worker.mjs')],bundle:true,format:'esm',write:false,plugins:[readerFontPlugin()]});
globalThis.pdfjsWorker=await import('data:text/javascript;base64,'+Buffer.from(worker.outputFiles[0].contents).toString('base64'));
const output=resolve(process.argv[2]);await mkdir(output,{recursive:true});
for(const file of process.argv.slice(3)){
  const bytes=new Uint8Array(await readFile(file));
  const doc=await getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,cMapUrl:join(root,'node_modules/pdfjs-dist/cmaps/'),cMapPacked:true,standardFontDataUrl:join(root,'node_modules/pdfjs-dist/standard_fonts/'),fontExtraProperties:true,verbosity:VerbosityLevel.ERRORS}).promise;
  const report={file,pages:doc.numPages,legacyPages:[],examples:[],fonts:[]};
  for(let n=1;n<=doc.numPages;n++){
    const page=await doc.getPage(n),tc=await page.getTextContent(),ops=await page.getOperatorList();
    const changes=ops.fnArray.flatMap((op,i)=>op===OPS.showText?ops.argsArray[i][0].filter(g=>g.readerGbkFamily):[]);
    if(changes.length){
      const item={page:n,items:tc.items.length,changed:changes.length,sample:tc.items.map(it=>it.str||'').join(' ').slice(0,300),changes:changes.slice(0,5).map(g=>({bytes:g.originalCharCode.toString(16),to:g.unicode}))};
      report.legacyPages.push(item);
    }
    if(n<=4)report.examples.push({page:n,text:tc.items.map(it=>it.str||'').join(' ').slice(0,300)});
    if(n%100===0)console.log(JSON.stringify({file,page:n,flagged:report.legacyPages.length}));
    page.cleanup();
  }
  for(const n of new Set([...report.legacyPages.slice(0,3).map(p=>p.page),1,Math.min(doc.numPages,20)])){
    const page=await doc.getPage(n),tc=await page.getTextContent();await page.getOperatorList();
    const fonts=[];
    for(const name of new Set(tc.items.map(it=>it.fontName).filter(Boolean))){
      let font;try{font=page.commonObjs.get(name);}catch{}
      fonts.push({id:name,style:tc.styles[name],...(font?{name:font.name,loadedName:font.loadedName,missingFile:font.missingFile,type:font.type,subtype:font.subtype,dataBytes:font.data?.length,toUnicode:font.toUnicode,encoding:font.encoding}:{}),sample:tc.items.filter(it=>it.fontName===name).map(it=>it.str).join(' ').slice(0,250)});
    }
    report.fonts.push({page:n,fonts});page.cleanup();
  }
  await doc.destroy();
  const name=file.includes('昆虫')?'insects':file.includes('下卷')?'russell-lower':file.includes('西方哲学史')?'russell-upper':basename(file,'.pdf');
  await writeFile(join(output,name+'.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({file,pages:report.pages,legacy:report.legacyPages.length,changed:report.legacyPages.filter(it=>it.changed).length,examples:report.legacyPages.filter(it=>it.changed).slice(0,3)}));
}
