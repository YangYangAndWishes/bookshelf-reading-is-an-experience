const {app,protocol,net}=require('electron');
const {join}=require('node:path');
const {pathToFileURL,fileURLToPath}=require('node:url');
const {readFile}=require('node:fs/promises');
const assert=require('node:assert/strict');
const [project,root]=process.argv.slice(2);
app.setPath('userData',join(root,'profile'));
protocol.registerSchemesAsPrivileged([{scheme:'pdfres',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
(async()=>{
  await app.whenReady();const results=[];
  for(const mode of ['source','asar']){
    const source=mode==='source'?project:join(root,'fixture.asar');
    const {createPdfResourceHandler}=await import(pathToFileURL(join(source,'src/pdf-resource-protocol.mjs')).href);
    const base=mode==='source'?join(root,'resources','pdfjs-dist'):join(source,'node_modules','pdfjs-dist'),opened=[];
    protocol.handle('pdfres',createPdfResourceHandler(base,url=>{opened.push(url);return net.fetch(url);}));
    for(const path of ['cmaps/GBK-EUC-H.bcmap','standard_fonts/LiberationSans-Regular.ttf','standard_fonts/FoxitSerif.pfb']){
      const response=await net.fetch('pdfres://local/'+path);assert.equal(response.status,200,path);
      assert.equal(response.headers.get('Access-Control-Allow-Origin'),'null');
      assert.deepEqual(Buffer.from(await response.arrayBuffer()),await readFile(join(base,path)));
    }
    assert.equal(opened.length,3);opened.length=0;
    for(const path of ['package.json','..%5cpdfjs-dist-private%5csentinel.bcmap','cmaps/%2e%2e%5c%2e%2e%5cpdfjs-dist-private%5csentinel.bcmap','standard_fonts/LICENSE_FOXIT']){
      const response=await net.fetch('pdfres://local/'+path);assert.equal(response.status,403,path);assert.ok(!(await response.text()).includes('sentinel content'));
    }
    assert.equal((await net.fetch('pdfres://other/cmaps/GBK-EUC-H.bcmap')).status,403);
    assert.equal((await net.fetch('pdfres://local/cmaps/GBK-EUC-H.bcmap',{method:'POST',body:'test'})).status,405);
    assert.equal((await net.fetch('pdfres://local/cmaps/missing.bcmap')).status,404);
    assert.deepEqual(opened,[]);
    // A link in the ASAR header exercises Electron's realpath implementation
    // without requiring Windows file-symlink creation privileges.
    if(mode==='asar'){
      assert.equal((await net.fetch('pdfres://local/cmaps/escape.bcmap')).status,403);assert.deepEqual(opened,[]);
      const alias=await net.fetch('pdfres://local/cmaps/alias.bcmap');assert.equal(alias.status,200);
      assert.deepEqual(Buffer.from(await alias.arrayBuffer()),await readFile(join(base,'cmaps/GBK-EUC-H.bcmap')));
      assert.equal(fileURLToPath(opened[0]),join(base,'cmaps/GBK-EUC-H.bcmap'));
    }
    results.push({mode,resources:3,deniedBeforeFileFetch:true,missing:404,method:405,archiveLinks:mode==='asar'});
    protocol.unhandle('pdfres');
  }
  console.log('PDF_RESOURCE_NATIVE_OK',JSON.stringify(results));app.exit(0);
})().catch(error=>{console.error(error);app.exit(1);});
