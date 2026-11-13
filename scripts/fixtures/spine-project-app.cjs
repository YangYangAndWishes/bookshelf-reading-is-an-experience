const {app,dialog}=require('electron');
const {join}=require('node:path');
const {pathToFileURL}=require('node:url');
const fs=require('node:fs/promises');
const assert=require('node:assert/strict');
const [projectRoot,root]=process.argv.slice(2);
app.setPath('userData',join(root,'userData'));
app.on('window-all-closed',()=>{});
app.whenReady().then(async()=>{
  const {project}=await import(pathToFileURL(join(projectRoot,'scripts/fixtures/spine-project.mjs')));
  const maker=require(join(projectRoot,'modules/bookspine-maker/out/main/embed.js'));
  let openFile=null,saveFile=join(root,'saved.bspine');
  dialog.showOpenDialog=async()=>openFile?{canceled:false,filePaths:[openFile]}:{canceled:true,filePaths:[]};
  dialog.showSaveDialog=async()=>({canceled:false,filePath:saveFile});
  maker.registerSpineMakerIpc();const win=maker.createSpineMakerWindow();
  const errors=[];win.webContents.on('console-message',event=>{if(event.level==='error')errors.push(event.message);});
  await new Promise((resolve,reject)=>{win.webContents.once('did-finish-load',resolve);win.webContents.once('did-fail-load',(_e,c,d)=>reject(Error(d)));});
  const js=code=>win.webContents.executeJavaScript(code);
  async function wait(code){for(let i=0;i<200;i++){if(await js(code))return;await new Promise(r=>setTimeout(r,25));}throw Error('UI condition timed out: '+code);}
  async function click(text){await js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&b.textContent.includes(${JSON.stringify(text)}));if(!b)throw Error('button missing');b.click();})()`);}
  async function clearToasts(){await js(`document.querySelectorAll('.toast').forEach(x=>x.click())`);await new Promise(r=>setTimeout(r,30));}
  async function save(){await fs.rm(saveFile,{force:true});await click('保存工程');for(let i=0;i<200;i++){try{return JSON.parse(await fs.readFile(saveFile,'utf8'));}catch{await new Promise(r=>setTimeout(r,25));}}throw Error('save timed out');}
  async function beginOpen(p){openFile=join(root,'input.bspine');await fs.writeFile(openFile,typeof p==='string'?p:JSON.stringify(p));await clearToasts();await click('打开工程');}
  async function open(p,success){await beginOpen(p);await wait(`[...document.querySelectorAll('.toast')].some(x=>x.textContent.includes(${JSON.stringify(success?'工程已载入':'失败：')}))`);}
  await wait(`document.querySelectorAll('button').length>5`);await click('书脊绘制');
  const original=await save();
  // The existing generated default project must pass the new loader unchanged.
  await open(original,true);assert.deepEqual(await save(),original);
  const valid=project();await open(valid,true);assert.deepEqual(await save(),valid);
  const canvasBefore=await js(`document.querySelector('.compose-canvas').toDataURL()`);
  const badCases=[['version',p=>p.version=9],['dimensions',p=>p.doc.width=-2],['huge',p=>{p.doc.width=1e12;p.doc.height=1e12;}],['layer',p=>p.doc.layers[0].kind='unknown'],['duplicate',p=>p.doc.layers[1].id=p.doc.layers[0].id],['color',p=>p.doc.background.from='bad-color'],['decode',p=>p.doc.layers[4].src='data:image/png;base64,AAAA']];
  for(const [name,edit]of badCases){const p=project();edit(p);await open(p,false);assert.deepEqual(await save(),valid,name);assert.equal(await js(`document.querySelector('.compose-canvas').toDataURL()`),canvasBefore,name+' canvas');}
  await open('{broken',false);assert.deepEqual(await save(),valid);
  openFile=null;await clearToasts();await click('打开工程');assert.deepEqual(await save(),valid);
  // Editing and a new valid load still work after all rejected loads.
  await click('矩形');const edited=await save();assert.equal(edited.doc.layers.length,valid.doc.layers.length+1);
  await open(valid,true);assert.deepEqual(await save(),valid);
  // Delay exactly one actual image decode, without replacing the decoder or
  // production bridge. This makes the two asynchronous race orders repeatable.
  async function holdNextImage(){await js(`(()=>{const Original=window.Image;window.__releaseProjectImage=null;window.Image=function(){const img=new Original();window.Image=Original;Object.defineProperty(img,'src',{configurable:true,set(value){window.__releaseProjectImage=()=>{delete img.src;img.src=value;};}});return img;};})()`);}
  await holdNextImage();await beginOpen(valid);await wait(`typeof window.__releaseProjectImage==='function'`);
  await click('矩形');const duringLoad=await save();await clearToasts();await js(`window.__releaseProjectImage()`);
  await wait(`[...document.querySelectorAll('.toast.error')].some(x=>x.textContent.includes('载入期间当前工程已修改'))`);
  assert.deepEqual(await save(),duringLoad);
  await holdNextImage();await beginOpen(valid);await wait(`typeof window.__releaseProjectImage==='function'`);
  const newer=project();newer.doc.background.color='#223344';newer.doc.layers[3].text='较新的工程';
  await open(newer,true);await js(`window.__releaseProjectImage()`);await new Promise(r=>setTimeout(r,100));
  assert.deepEqual(await save(),newer);
  assert.deepEqual(errors,[]);
  console.log('SPINE_PROJECT_UI_OK '+JSON.stringify({invalidCases:badCases.length+1,roundTrip:true,canvasPreserved:true,editableAfterFailure:true,originalBytesPreserved:true,editsDuringLoadPreserved:true,latestOpenWins:true}));
  win.destroy();app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
