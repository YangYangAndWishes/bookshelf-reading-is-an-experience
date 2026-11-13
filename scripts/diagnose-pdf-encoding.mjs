import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';
import {getDocument,VerbosityLevel} from 'pdfjs-dist/legacy/build/pdf.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
const source=await readFile(join(root,'modules/bookshelf/renderer/pdf/entry.js'),'utf8');
const begin=source.indexOf('const REVERSE_BYTE'),end=source.indexOf('// 文本层：');
const original=vm.runInNewContext(source.slice(begin,end)+';({repairLegacyText,pageHighRatio})',{TextDecoder});
const output=resolve(process.argv[2]);await mkdir(output,{recursive:true});
for(const file of process.argv.slice(3)){
  const bytes=new Uint8Array(await readFile(file));
  const doc=await getDocument({data:bytes,isEvalSupported:false,useSystemFonts:true,cMapUrl:join(root,'node_modules/pdfjs-dist/cmaps/'),cMapPacked:true,standardFontDataUrl:join(root,'node_modules/pdfjs-dist/standard_fonts/'),fontExtraProperties:true,verbosity:VerbosityLevel.ERRORS}).promise;
  const report={file,pages:doc.numPages,legacyPages:[],examples:[],fonts:[]};
  for(let n=1;n<=doc.numPages;n++){
    const page=await doc.getPage(n),tc=await page.getTextContent(),ratio=original.pageHighRatio(tc.items);
    if(ratio>=.3){
      const changes=tc.items.filter(it=>it.str&&original.repairLegacyText(it.str)!==it.str);
      const item={page:n,ratio,items:tc.items.length,changed:changes.length,sample:tc.items.map(it=>it.str||'').join(' ').slice(0,300),changes:changes.slice(0,5).map(it=>({from:it.str,to:original.repairLegacyText(it.str),font:it.fontName}))};
      report.legacyPages.push(item);
    }
    if(n<=4)report.examples.push({page:n,ratio,text:tc.items.map(it=>it.str||'').join(' ').slice(0,300)});
    if(n%100===0)console.log(JSON.stringify({file,page:n,flagged:report.legacyPages.length}));
    page.cleanup();
  }
  for(const n of [...new Set([...report.legacyPages.filter(p=>p.changed).slice(0,3).map(p=>p.page),...report.legacyPages.slice(0,2).map(p=>p.page),2,20])]){
    const page=await doc.getPage(n),tc=await page.getTextContent();await page.getOperatorList();
    const fonts=[];
    for(const name of new Set(tc.items.map(it=>it.fontName).filter(Boolean))){
      let font;try{font=page.commonObjs.get(name);}catch{}
      fonts.push({id:name,style:tc.styles[name],...(font?{name:font.name,loadedName:font.loadedName,missingFile:font.missingFile,type:font.type,subtype:font.subtype,dataBytes:font.data?.length,toUnicode:font.toUnicode,encoding:font.encoding}:{}),sample:tc.items.filter(it=>it.fontName===name).map(it=>it.str).join(' ').slice(0,250)});
    }
    report.fonts.push({page:n,fonts});page.cleanup();
  }
  await doc.destroy();
  const name=file.includes('昆虫')?'insects':file.includes('下卷')?'russell-lower':'russell-upper';
  await writeFile(join(output,name+'.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify({file,pages:report.pages,legacy:report.legacyPages.length,changed:report.legacyPages.filter(it=>it.changed).length,examples:report.legacyPages.filter(it=>it.changed).slice(0,3)}));
}
