import {build} from 'esbuild';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {basename,dirname,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));

// Apply the reader's byte-pair correction at the common render/extract
// boundary. The pinned library keeps ownership of painting and positioning.
export function readerFontPlugin(){
  return {name:'reader-gbk-glyphs',setup(build){
    build.onResolve({filter:/^bookshelf:reader-glyphs$/},()=>({path:resolve(root,'scripts/pdf-legacy-glyphs.mjs')}));
    build.onLoad({filter:/[\\/]pdfjs-dist[\\/]build[\\/]pdf(?:\.worker)?\.mjs$/},async({path})=>{
      let contents=await readFile(path,'utf8');
      function replace(before,after,count=1){
        if(contents.split(before).length!==count+1)throw Error('PDF.js glyph integration no longer matches '+basename(path)+': '+before);
        contents=contents.replaceAll(before,after);
      }
      if(basename(path)==='pdf.worker.mjs'){
        contents='import {legacyGbkFamily,readerGlyphs} from "bookshelf:reader-glyphs";\n'+contents;
        replace('if (!file || file.isEmpty) {\n      if (file)', 'if (!file || file.isEmpty) {\n      this.readerGbkFamily = legacyGbkFamily(name, properties);\n      if (file)');
        replace('const glyphs = font.charsToGlyphs(chars2);','const glyphs = readerGlyphs(font, chars2);',2);
        replace('let charSpacing = textState.charSpacing + (i + 1 === ii','let charSpacing = textState.charSpacing * (glyph.readerGbkFamily ? 2 : 1) + (i + 1 === ii');
        replace('charSpacing += scaledDim + textState.wordSpacing;','charSpacing += scaledDim + (glyph.readerGbkFamily ? 0 : textState.wordSpacing);');
      }else{
        replace('let restoreNeeded = false;\n      const spacing = (glyph.isSpace ? wordSpacing : 0) + charSpacing;',
                `let restoreNeeded = false;
      if (glyph.readerGbkFamily) {
        ctx.save();
        ctx.font = ctx.font.replace(/px .+$/, "px " + glyph.readerGbkFamily);
      }
      const spacing = (glyph.isSpace ? wordSpacing : 0) + charSpacing * (glyph.readerGbkFamily ? 2 : 1);`);
        replace('if (restoreNeeded) {\n        ctx.restore();\n      }','if (restoreNeeded) ctx.restore();\n      if (glyph.readerGbkFamily) ctx.restore();');
      }
      return {contents,resolveDir:dirname(path),loader:'js'};
    });
  }};
}

// Both shells ship generated PDF.js bundles. Rebuild the optional reader too:
// keeping entry.js current is insufficient when HTML loads an older pdf-lib.js.
export async function buildPdfBundles({write=true}={}) {
  const outputs=[];
  for(const entry of ['renderer/pdf/entry.js','modules/bookshelf/renderer/pdf/entry.js']) {
    if(!existsSync(resolve(root,entry)))continue; // Reader remains optional.
    const outfile=entry.replace(/entry\.js$/,'pdf-lib.js');
    const result=await build({absWorkingDir:root,entryPoints:[entry],outfile,bundle:true,format:'iife',target:'chrome120',write,
      // A historical standalone reader may have its own node_modules. Always
      // bundle the reviewed dependency installed from the root lockfile.
      alias:{'pdfjs-dist':resolve(root,'node_modules/pdfjs-dist')},
      plugins:entry.startsWith('modules/bookshelf/')?[readerFontPlugin()]:[],
      legalComments:'inline',banner:{js:'/*! Modified distribution: bundled with Bookshelf integration code. Upstream PDF.js notices are retained below; see THIRD_PARTY_NOTICES.md and resources/legal for full license texts. */'}});
    outputs.push({entry,outfile,...(!write?{contents:result.outputFiles[0].contents}:{})});
  }
  return outputs;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({built:(await buildPdfBundles()).map(output=>output.outfile)}));
}
