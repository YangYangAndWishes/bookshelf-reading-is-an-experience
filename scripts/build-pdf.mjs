import {build} from 'esbuild';
import {existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('..',import.meta.url));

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
      legalComments:'inline',banner:{js:'/*! Modified distribution: bundled with Bookshelf integration code. Upstream PDF.js notices are retained below; see THIRD_PARTY_NOTICES.md and resources/legal for full license texts. */'}});
    outputs.push({entry,outfile,...(!write?{contents:result.outputFiles[0].contents}:{})});
  }
  return outputs;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({built:(await buildPdfBundles()).map(output=>output.outfile)}));
}
