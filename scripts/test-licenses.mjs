import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,cp,copyFile,mkdir,readFile,writeFile,rm} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {checkLicenses} from './check-licenses.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
test('license gate rejects removed notices, changed dependencies and stale embedded bundles',async()=>{
  const work=await mkdtemp(join(root,'.smoke-licenses-'));
  try{
    await cp(join(root,'legal'),join(work,'legal'),{recursive:true});
    for(const file of ['LICENSE','THIRD_PARTY_NOTICES.md','package-lock.json','modules/bookspine-maker/out/renderer/assets/index-CGKiILBP.js','third_party/pdfjs-dist/provenance.json','third_party/pdfjs-dist/4.10.38-bookshelf.1.tgz']){
      await mkdir(dirname(join(work,file)),{recursive:true});await copyFile(join(root,file),join(work,file));
    }
    await checkLicenses(work);
    const ffmpegInfo=JSON.parse(await readFile(join(work,'legal/ffmpeg/source.json'),'utf8'));
    const ffmpegArchive=join('legal/ffmpeg',ffmpegInfo.sourceArchive);
    await writeFile(join(work,ffmpegArchive),'incomplete source');
    await assert.rejects(checkLicenses(work),/FFmpeg source archive changed/);
    await copyFile(join(root,ffmpegArchive),join(work,ffmpegArchive));
    const pdfArchive='third_party/pdfjs-dist/4.10.38-bookshelf.1.tgz';
    await writeFile(join(work,pdfArchive),'unreviewed replacement');
    await assert.rejects(checkLicenses(work),/Rebuilt PDF archive changed/);
    await copyFile(join(root,pdfArchive),join(work,pdfArchive));
    const originalManifest=JSON.parse(await readFile(join(root,'legal/manifest.json'),'utf8'));
    const fontMaterial=originalManifest.materials['npm/pdfjs-dist@4.10.38-bookshelf.1/standard_fonts/LICENSE_LIBERATION'];
    const font='legal/'+fontMaterial.file;
    await rm(join(work,font));await assert.rejects(checkLicenses(work),/Legal file set changed/);
    await copyFile(join(root,font),join(work,font));
    const inventory=JSON.parse(await readFile(join(work,'legal/reference/native-components.json'),'utf8'));
    const ftName=inventory.components.find(item=>item.component==='freetype').files.find(item=>item.file.endsWith('/FTL.TXT')).file;
    const ft='legal/'+originalManifest.materials[ftName].file;
    await rm(join(work,ft));await assert.rejects(checkLicenses(work),/Legal file set changed/);
    await copyFile(join(root,ft),join(work,ft));
    const reviewFile=join(work,'legal/reference/native-review.json');
    const review=JSON.parse(await readFile(reviewFile,'utf8'));review.status='complete';review.remaining=[{id:'regression',item:'Unresolved evidence'}];
    const reviewBytes=JSON.stringify(review);await writeFile(reviewFile,reviewBytes);
    const manifestFile=join(work,'legal/manifest.json');
    const manifest=JSON.parse(await readFile(manifestFile,'utf8'));
    manifest.files['reference/native-review.json']=createHash('sha256').update(reviewBytes).digest('hex');
    Object.assign(manifest.materials['native-review.json'],{sha256:manifest.files['reference/native-review.json'],bytes:Buffer.byteLength(reviewBytes)});
    await writeFile(manifestFile,JSON.stringify(manifest));
    await assert.rejects(checkLicenses(work),/Native review status contradicts remaining items/);
    await copyFile(join(root,'legal/reference/native-review.json'),reviewFile);
    await copyFile(join(root,'legal/manifest.json'),manifestFile);
    await writeFile(join(work,font),'MIT');await assert.rejects(checkLicenses(work),/Legal file changed/);
    await copyFile(join(root,font),join(work,font));
    // Even if the aggregate checksum is refreshed, truncating/replacing one
    // original copyright or font license must still fail its own checksum.
    const changed=await readFile(join(work,font));changed[fontMaterial.offset]^=1;
    await writeFile(join(work,font),changed);
    const altered=structuredClone(originalManifest);
    altered.files[fontMaterial.file]=createHash('sha256').update(changed).digest('hex');
    await writeFile(manifestFile,JSON.stringify(altered));
    await assert.rejects(checkLicenses(work),/Original legal material changed/);
    await copyFile(join(root,font),join(work,font));
    await copyFile(join(root,'legal/manifest.json'),manifestFile);
    const lock=JSON.parse(await readFile(join(work,'package-lock.json'),'utf8'));
    lock.packages['node_modules/strnum'].integrity='sha512-changed';
    await writeFile(join(work,'package-lock.json'),JSON.stringify(lock));await assert.rejects(checkLicenses(work),/License archive integrity changed/);
    await copyFile(join(root,'package-lock.json'),join(work,'package-lock.json'));
    await writeFile(join(work,'modules/bookspine-maker/out/renderer/assets/index-CGKiILBP.js'),'new embedded library');
    await assert.rejects(checkLicenses(work),/Embedded dependency changed/);
  }finally{await rm(work,{recursive:true,force:true});}
});
