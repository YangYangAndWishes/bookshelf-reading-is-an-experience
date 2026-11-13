import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join,resolve,relative,isAbsolute} from 'node:path';
import {fileURLToPath} from 'node:url';
import AdmZip from 'adm-zip';
import {getEpubData} from '../src/services/epub.mjs';
import {getEpubData as readerEpub} from '../modules/bookshelf/src/services/epub.mjs';
import {readMarkdownCover} from '../src/services/markdown-cover.mjs';

const root=fileURLToPath(new URL('..',import.meta.url));
async function fixture(action){
  const dir=await mkdtemp(join(root,'.smoke-xml-'));
  try{return await action(dir);}finally{
    const rel=relative(root,resolve(dir));assert.ok(!isAbsolute(rel)&&/^\.smoke-xml-[^/\\]+$/.test(rel));
    await rm(dir,{recursive:true,force:true});
  }
}

test('upgraded XML parser preserves EPUB namespaces, metadata, Unicode, full text and original cover bytes',()=>fixture(async dir=>{
  const cover=Buffer.from('original cover bytes are passed through unchanged'),body='中文 & 雪 ☃ 😀\n第二段';
  const zip=new AdmZip();
  zip.addFile('META-INF/container.xml',Buffer.from('<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OPS/book.opf"/></rootfiles></container>'));
  zip.addFile('OPS/book.opf',Buffer.from('<package xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>书架 &amp; 阅读</dc:title><dc:creator>作者 &#x96EA;</dc:creator><dc:publisher>工作室</dc:publisher><meta name="cover" content="cover"/></metadata><manifest><item id="cover" href="images/%E5%B0%81%E9%9D%A2.png"/><item id="chapter" href="text/chapter.xhtml"/></manifest><spine><itemref idref="chapter"/></spine></package>'));
  zip.addFile('OPS/images/封面.png',cover);
  zip.addFile('OPS/text/chapter.xhtml',Buffer.from('<html><head><title>章节 &amp; 完整文本</title></head><body><p>中文 &amp; 雪 &#x2603; &#128512;</p><p>第二段</p></body></html>'));
  const file=join(dir,'namespaces.epub');await writeFile(file,zip.toBuffer());const original=await readFile(file);
  // The previous parser also left numeric metadata references unchanged with
  // htmlEntities disabled. Text flows still decode them in htmlToText.
  const expected={title:'书架 & 阅读',author:'作者 &#x96EA;',publisher:'工作室',pageCount:1,coverDataUrl:'data:image/png;base64,'+cover.toString('base64'),flows:[{chapterTitle:'章节 & 完整文本',text:body}]};
  assert.deepEqual(getEpubData(file),expected);assert.deepEqual(readerEpub(file),expected);
  const summary=getEpubData(file,{summary:true});assert.equal(summary.coverDataUrl,expected.coverDataUrl);assert.equal(summary.pageCount,expected.pageCount);
  assert.deepEqual(await readFile(file),original);
}));

test('upgraded XML parser keeps accepted SVG cover bytes and refuses external SVG references',()=>fixture(async dir=>{
  const file=join(dir,'cover.svg'),svg=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="2560" height="1440"><rect width="2560" height="1440" fill="#27a9bc"/></svg>');
  await writeFile(file,svg);const result=await readMarkdownCover(file);
  assert.equal(result,'data:image/svg+xml;base64,'+svg.toString('base64'));
  await writeFile(file,'<svg xmlns="http://www.w3.org/2000/svg"><image href="https://example.invalid/private.png"/></svg>');
  await assert.rejects(readMarkdownCover(file),/外部内容/);
}));
