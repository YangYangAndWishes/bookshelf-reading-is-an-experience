import test from 'node:test';
import assert from 'node:assert/strict';
import {writeFile,readFile,access} from 'node:fs/promises';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {ROOT,loadRuntime,withWorkspace,hash} from '../lib/common.mjs';
import {prepareSource} from '../lib/source.mjs';
import {validatePackage} from '../lib/package.mjs';
import {buildTheme} from '../build-theme.mjs';
import {solve} from '../../skills/bookshelf-theme-maker/scripts/solve-foreground.mjs';
import {checkImageDimensions,generationRequirements} from '../lib/image-requirements.mjs';

async function fixedCanvases(work,source){
  const {canvas,resourcePolicy}=await loadRuntime();
  for(const category of ['background','shelf','plaque']){
    const [w,h]=resourcePolicy.images[category],image=canvas.createCanvas(w,h);image.getContext('2d').fillRect(0,0,w,h);
    await writeFile(join(work,category+'.png'),image.toBuffer('image/png'));source[category]={...source[category],file:category+'.png'};
  }
}

async function fixture(work){
  const {canvas}=await loadRuntime();const image=canvas.createCanvas(8,8),ctx=image.getContext('2d');ctx.fillStyle='#888888';ctx.fillRect(0,0,8,8);
  await writeFile(join(work,'first.png'),image.toBuffer('image/png'));ctx.fillStyle='#ffffff';ctx.fillRect(3,3,1,1);await writeFile(join(work,'second.png'),image.toBuffer('image/png'));
  const source={authoringVersion:1,name:'Toolkit fixture',spines:Array.from({length:36},()=>({file:'first.png'})),decorations:Array.from({length:36},()=>({file:'first.png'})),crossLayer:Array.from({length:12},()=>({file:'first.png',span:2,crossLayerEnabled:true})),shelf:{color:'#888888',widthScale:.8,visibleRows:2,safeInsets:{top:4,bottom:5,left:10,right:10},jumpScroll:true},background:{color:'#ffffff'},plaque:{color:'#eeeeee'},typography:{family:'serif',color:'auto'},foreground:[{file:'first.png',anchor:'viewport',x:50,y:90,width:10,interaction:'fade-out',opacity:.5}]};
  source.decorations[0].animation={frames:[{file:'first.png',duration:80},{file:'second.png',duration:100}]};source.decorations[0].useBuiltinInteraction=false;
  source.decorations[0].backgroundCount=2;source.crossLayer[0].backgroundCount=3;source.d00={color:'transparent',span:1,backgroundCount:2,backgroundLayers:[1]};
  const path=join(work,'source.json');await writeFile(path,JSON.stringify(source));return{source,path};
}

test('v2 requires semantic inventory, unique decoration images and 16 bound titles; vacant slots are filled within their family',()=>withWorkspace(async work=>{
 const {source,path}=await fixture(work);
 source.authoringVersion=2;source.spines.forEach((r,i)=>r.placeholderTitle='测试书名'+i);
 source.decorations=Array.from({length:36},()=>({enabled:false}));source.crossLayer=Array.from({length:12},()=>({enabled:false}));
 source.decorations[0]={file:'first.png',span:2};source.crossLayer[0]={file:'second.png',span:1};
 source.metadata={decorationInventory:[{slot:'D01',name:'高摆件',kind:'standing',reason:'底座可摆放'},{slot:'X01',name:'短挂件',kind:'hanging',reason:'顶部悬挂'}]};
 await writeFile(path,JSON.stringify(source));const prepared=await prepareSource(path);
 assert.ok(prepared.warnings.some(w=>w.label==='X01'&&w.message.includes('hanging')));
 assert.equal(prepared.native.decorations.D02.enabled,false);assert.equal(prepared.native.spines.B36.placeholderTitle,'测试书名35');
 const report=await buildTheme(path,join(work,'v2.zip'));assert(report.passed);assert.equal(report.enabledSlots.decorations.length,36);assert.equal(report.enabledSlots.crossLayer.length,12);
 for(const mutate of [s=>s.spines.forEach(r=>r.placeholderTitle='同名'),s=>delete s.spines[0].placeholderTitle,s=>s.metadata.decorationInventory[0].kind='hanging',s=>s.crossLayer[0].file='first.png',s=>s.decorations[1]={file:'first.png'}]){
  const copy=structuredClone(source);mutate(copy);await writeFile(path,JSON.stringify(copy));await assert.rejects(prepareSource(path));
 }
}));
test('visible mount descriptions follow suspension rather than slot prefix or span',()=>withWorkspace(async work=>{
  const {source,path}=await fixture(work);
  source.authoringVersion=2;
  source.spines.forEach((r,i)=>r.placeholderTitle='测试书名'+i);
  source.decorations=Array.from({length:36},()=>({enabled:false}));
  source.crossLayer=Array.from({length:12},()=>({enabled:false}));
  const inventory=source.metadata={decorationInventory:[]};
  for(const [category,slot,span] of [['decorations','D01',1],['crossLayer','X01',1],['crossLayer','X01',2]]){
    const item={slot,name:'挂件',kind:'suspended',reason:'重量由顶部挂钩承受'};
    source[category][0]={file:'first.png',span};
    inventory.decorationInventory=[item];
    await writeFile(path,JSON.stringify(source));
    await assert.rejects(prepareSource(path),new RegExp(slot+'.*mountPoint'));
    item.mountPoint='顶部短链连到固定钩';
    await writeFile(path,JSON.stringify(source));
    const result=await prepareSource(path);
    assert.deepEqual(result.suspensionReview,[{slot,name:item.name,mountPoint:item.mountPoint}]);
    assert.ok(!('mountPoint' in result.native[category][slot]));
    source[category][0]={enabled:false};
  }
  source.crossLayer[0]={file:'first.png'};
  inventory.decorationInventory=[{slot:'X01',kind:'draping',name:'层板垂布',reason:'布搭在板上，边缘垂落'}];
  await writeFile(path,JSON.stringify(source));
  const report=await buildTheme(path,join(work,'drape.zip'));
  assert.deepEqual(report.suspensionReview,[]);
}));
test('native build preserves layout, full animation frames and stable import; refuses overwrite',()=>withWorkspace(async work=>{
  const {path}=await fixture(work),out=join(work,'theme.zip'),report=await buildTheme(path,out,join(work,'report.json'));
  assert.equal(report.passed,true);assert.equal(report.visualAcceptance,false);
  const {AdmZip}=await loadRuntime();const zip=new AdmZip(await readFile(out));const config=JSON.parse(zip.readAsText('theme.json'));
  assert.equal(config.shelf.widthScale,.8);assert.equal(config.shelf.jumpScroll,true);assert.deepEqual(config.decorations.D01.animation.frames.map(f=>f.duration),[80,100]);
  assert.equal(config.foreground[0].interaction,'fade-out');assert.ok(report.assets.length<85);
  assert.equal(config.decorations.D00.backgroundCount,2);assert.equal(config.decorations.D01.backgroundCount,2);assert.equal(config.crossLayer.X01.backgroundCount,3);
  await assert.rejects(buildTheme(path,out),/已存在/);assert.equal((await validatePackage(await readFile(out))).passed,true);
}));
test('source mistakes fail before implicit native fallback or clamping',()=>withWorkspace(async work=>{
  const {source,path}=await fixture(work);
  const mutations=[s=>s.spines.pop(),s=>s.shelf.widthScale=2.01,s=>s.foreground[0].width=101,s=>s.decorations[0].direction='reverse',s=>s.spines[0].file='../escape.png',s=>s.spines[0].file='missing.png',s=>s.crossLayer[0].crossLayerEnabled=false,s=>s.d00={color:'#ffffff'},s=>s.decorations[0].animation.frames[0].file='second.png',s=>s.shelf.safeInsets.left=36,s=>s.decorations[0].visual='pothos',s=>s.foreground[0].visual='chair-cat'];
  for(const mutate of mutations){const s=structuredClone(source);mutate(s);await writeFile(path,JSON.stringify(s));await assert.rejects(prepareSource(path));}
  await assert.rejects(access(join(work,'theme.zip')));
}));

test('UHD source build keeps full-screen pixels, D cross-layer quality and HD animation budget',()=>withWorkspace(async work=>{
  const {source,path}=await fixture(work),{canvas}=await loadRuntime();
  const uhd=canvas.createCanvas(3840,2160);uhd.getContext('2d').fillRect(0,0,3840,2160);
  await writeFile(join(work,'uhd.png'),uhd.toBuffer('image/png'));
  const cross=canvas.createCanvas(1000,1752);cross.getContext('2d').fillRect(0,0,1000,1752);
  await writeFile(join(work,'cross.png'),cross.toBuffer('image/png'));
  source.background={file:'uhd.png'};
  source.foreground=[{file:'uhd.png',anchor:'viewport',animation:{frames:Array.from({length:4},()=>({file:'uhd.png',duration:100}))},useBuiltinInteraction:false}];
  source.decorations[0]={file:'cross.png',span:2};source.crossLayer[0]={file:'cross.png',span:2};
  await writeFile(path,JSON.stringify(source));
  const report=await buildTheme(path,join(work,'uhd.zip'));
  assert.equal(report.passed,true);
  const {AdmZip}=await loadRuntime(),zip=new AdmZip(await readFile(join(work,'uhd.zip'))),theme=JSON.parse(zip.readAsText('theme.json'));
  assert.equal(theme.background.imageWidth,3840);assert.equal(theme.background.imageHeight,2160);
  assert.equal(theme.foreground[0].imageWidth,3840);assert.equal(theme.foreground[0].animation.frames.length,4);
  assert.equal(theme.decorations.D01.imageHeight,1752);assert.equal(theme.decorations.D01.asset,theme.crossLayer.X01.asset);
  source.foreground[0].animation.frames=Array.from({length:31},()=>({file:'uhd.png',duration:100}));
  await writeFile(path,JSON.stringify(source));
  await assert.rejects(prepareSource(path),/2.56亿/);
}));
test('distributed blank template builds after its placeholders are filled',()=>withWorkspace(async work=>{
  const {path}=await fixture(work);const template=JSON.parse(await readFile(join(ROOT,'templates/source.template.json'),'utf8'));
  function fill(value){if(!value||typeof value!=='object')return;if(Object.hasOwn(value,'file'))value.file='first.png';for(const child of Object.values(value))fill(child)}
  fill(template);await fixedCanvases(work,template);await writeFile(path,JSON.stringify(template));const report=await buildTheme(path,join(work,'template.zip'));assert.equal(report.passed,true);assert.equal(report.slots.foreground,0);
  for(const category of ['background','shelf','plaque']){const item=report.dimensionAudit.find(r=>r.label===category);assert.deepEqual(item.savedSize,item.requiredCanvas);assert.equal(item.ratioVerified,true)}
}));
test('fixed canvases reject wrong ratios and missing pixels without stretching',async()=>{
  const {resourcePolicy:policy}=await loadRuntime();
  assert.deepEqual(generationRequirements(policy).fixedCanvases.shelf.ratio,[720,11]);
  for(const [category,width,height]of [['shelf',2048,105],['plaque',640,160],['background',2048,1152],['background',3840,2161],['shelf',1440,22]])assert.throws(()=>checkImageDimensions({category,width,height,label:category,policy}),/比例不符|分辨率不足/);
  const high=checkImageDimensions({category:'shelf',width:5760,height:88,label:'shelf',policy});assert.deepEqual(high.expectedSavedSize,[2880,44]);
  const book=checkImageDimensions({category:'spines',width:71,height:796,label:'B01',policy});assert.deepEqual(book.expectedSavedSize,[71,796]);
});
test('per-image plans validate source proportions and retained resolution for static images and every frame',()=>withWorkspace(async work=>{
  const {source,path}=await fixture(work);source.metadata={imagePlan:{D01:{width:8,height:8},'foreground[0]':{width:8,height:8}}};await writeFile(path,JSON.stringify(source));
  let report=await buildTheme(path,join(work,'planned.zip'));assert.equal(report.dimensionAudit.filter(a=>a.plannedSize).length,4);
  source.metadata.imagePlan.D01={width:16,height:16};await writeFile(path,JSON.stringify(source));await assert.rejects(prepareSource(path),/有效像素/);
  source.metadata.imagePlan.D01={width:8,height:4};await writeFile(path,JSON.stringify(source));await assert.rejects(prepareSource(path),/目标比例/);
  delete source.metadata.imagePlan.D01;source.metadata.imagePlan.D99={width:8,height:8};await writeFile(path,JSON.stringify(source));await assert.rejects(prepareSource(path),/没有对应/);
}));
test('legacy shelf proportions are rejected before build and by ZIP validation',()=>withWorkspace(async work=>{
  const {source,path}=await fixture(work),{canvas,AdmZip}=await loadRuntime();const image=canvas.createCanvas(2048,105);image.getContext('2d').fillRect(0,0,2048,105);const data=image.toBuffer('image/png'),asset=hash(data)+'.png';await writeFile(join(work,'thick.png'),data);
  source.shelf.file='thick.png';await writeFile(path,JSON.stringify(source));const out=join(work,'rejected.zip');await assert.rejects(buildTheme(path,out),/858×44/);await assert.rejects(access(out));
  delete source.shelf.file;await writeFile(path,JSON.stringify(source));await buildTheme(path,join(work,'valid.zip'));const zip=new AdmZip(await readFile(join(work,'valid.zip'))),theme=JSON.parse(zip.readAsText('theme.json'));theme.shelf={...theme.shelf,asset,imageWidth:2048,imageHeight:105};zip.addFile(asset,data);zip.updateFile('theme.json',Buffer.from(JSON.stringify(theme)));await assert.rejects(validatePackage(zip.toBuffer()),/比例不符/);
}));
test('ZIP rejects missing assets, tampered hashes, paths, unsupported version, config rewrites',()=>withWorkspace(async work=>{
  const {path}=await fixture(work),out=join(work,'theme.zip');await buildTheme(path,out);const bytes=await readFile(out);const {AdmZip}=await loadRuntime();
  for(const mutate of [z=>z.deleteFile(z.getEntries().find(e=>e.entryName.endsWith('.png')).entryName),z=>z.updateFile(z.getEntries().find(e=>e.entryName.endsWith('.png')).entryName,Buffer.from('bad')),z=>z.addFile('nested/file.png',Buffer.from('bad')),z=>{const c=JSON.parse(z.readAsText('theme.json'));c.version=2;z.updateFile('theme.json',Buffer.from(JSON.stringify(c)))},z=>{const c=JSON.parse(z.readAsText('theme.json'));c.shelf.widthScale=5;z.updateFile('theme.json',Buffer.from(JSON.stringify(c)))}]){const z=new AdmZip(bytes);mutate(z);await assert.rejects(validatePackage(z.toBuffer()));}
}));
test('CLI works from unrelated directory with spaces',()=>withWorkspace(async work=>{
  const {path}=await fixture(work);const out=join(work,'theme with spaces.zip');
  let run=spawnSync(process.execPath,[join(ROOT,'tools/build-theme.mjs'),path,out,'--standalone'],{cwd:work,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
  run=spawnSync(process.execPath,[join(ROOT,'tools/validate-theme.mjs'),out,'--standalone'],{cwd:work,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
}));
test('foreground solver accounts for remaining travel and rejects impossible placement',()=>{
  const result=solve({viewport:{width:1000,height:800},image:{width:200,height:200},anchors:[{source:[0,0],target:[400,300]}],scale:1});
  assert.equal(result.native.x,50);assert.equal(result.native.y,50);assert.equal(result.native.width,20);
  assert.throws(()=>solve({viewport:{width:100,height:100},image:{width:100,height:100},anchors:[{source:[0,0],target:[1,0]}],scale:1}),/fit|zero travel/);
});
test('GIF helper encodes a shared palette, keeps static pixels and never overwrites', {skip:!process.env.THEME_MAKER_TEST_PYTHON},()=>withWorkspace(async work=>{
  await fixture(work);const manifest=join(work,'frames.json');await writeFile(manifest,JSON.stringify({frames:[{file:'first.png',duration:80},{file:'second.png',duration:100}]}));
  const script=join(ROOT,'skills/bookshelf-theme-maker/scripts/encode-shared-palette-gif.py'),out=join(work,'preview.gif');
  const args=[script,'--manifest',manifest,'--root',work,'--output',out,'--category','decorations','--motion-roi','3','3','1','1'];
  const inputHash=hash(await readFile(join(work,'first.png')));
  let run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,args,{cwd:work,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
  const qa=JSON.parse(await readFile(join(work,'preview.qa.json'),'utf8'));assert.equal(qa.passed,true);assert.equal(qa.duration,180);assert.equal(qa.outsideMotionDifferenceFrames,0);
  run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,args,{cwd:work,encoding:'utf8'});assert.notEqual(run.status,0);assert.equal(hash(await readFile(join(work,'first.png'))),inputHash);
  const failed=join(work,'invalid-roi.gif');const wrong=[script,'--manifest',manifest,'--root',work,'--output',failed,'--category','decorations','--motion-roi','0','0','1','1'];
  run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,wrong,{cwd:work,encoding:'utf8'});assert.notEqual(run.status,0);await assert.rejects(access(failed));
  const {canvas}=await loadRuntime(),tall=canvas.createCanvas(4,851);tall.getContext('2d').fillRect(0,0,4,851);
  await writeFile(join(work,'tall.png'),tall.toBuffer('image/png'));
  await writeFile(manifest,JSON.stringify({frames:[{file:'tall.png',duration:80},{file:'tall.png',duration:100}]}));
  const tallOutput=join(work,'tall.gif'),base=[script,'--manifest',manifest,'--root',work,'--output',tallOutput];
  run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,base,{cwd:work,encoding:'utf8'});assert.notEqual(run.status,0);await assert.rejects(access(tallOutput));
  run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,[...base,'--category','decorations'],{cwd:work,encoding:'utf8'});assert.notEqual(run.status,0);assert.match(run.stderr,/exceeds decorations/);await assert.rejects(access(tallOutput));
  run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,[...base,'--category','crossLayer'],{cwd:work,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
  const tallQA=JSON.parse(await readFile(join(work,'tall.qa.json'),'utf8'));assert.deepEqual(tallQA.dimensions,[4,851]);assert.equal(tallQA.category,'crossLayer');
  const copied=join(work,'installed-gif-helper.py');await writeFile(copied,await readFile(script));
  run=spawnSync(process.env.THEME_MAKER_TEST_PYTHON,[copied,'--manifest',manifest,'--root',work,'--output',join(work,'installed.gif'),'--category','crossLayer','--toolkit',ROOT],{cwd:work,encoding:'utf8'});assert.equal(run.status,0,run.stderr);
}));


test('rendering style and local title overrides preserve independent defaults and dormant positions',()=>withWorkspace(async work=>{
  const {source,path}=await fixture(work);
  source.spines[2].placeholderTitle='第三款默认书名';
  source.d00.backgroundSpines={'1:0':{styleId:'B03',styleSelection:'manual'},'1:1':{spineText:'局部书名'},'4:66':{styleId:'B36',spineText:'未显示保留'}};
  source.decorations[0].backgroundSpines={'1:0':{styleId:'B03',spineText:'摆件书名'}};
  source.crossLayer[0].backgroundSpines={'2:1':{styleId:'B07'}};
  source.crossLayer[0].renderTitles={B07:'兼容书名'};
  await writeFile(path,JSON.stringify(source));
  const report=await buildTheme(path,join(work,'rendering.zip'));assert(report.passed);assert(report.warnings.some(w=>w.message.includes('renderTitles')));
  const {AdmZip}=await loadRuntime();const theme=JSON.parse(new AdmZip(await readFile(join(work,'rendering.zip'))).readAsText('theme.json'));
  assert.deepEqual(theme.decorations.D00.backgroundSpines,source.d00.backgroundSpines);
  assert.deepEqual(theme.decorations.D01.backgroundSpines,source.decorations[0].backgroundSpines);
  assert.deepEqual(theme.crossLayer.X01.backgroundSpines,source.crossLayer[0].backgroundSpines);
  assert.equal(theme.spines.B03.placeholderTitle,'第三款默认书名');assert.equal(theme.crossLayer.X01.renderTitles.B07,'兼容书名');
  for(const override of [{'1:0':{styleId:'b03'}},{'1:0':{styleId:'B37'}},{'0:0':{spineText:'无效'}},{'1:0':{spineText:42}},{'1:0':{renderStyles:'B03'}}]){
    const invalid=structuredClone(source);invalid.d00.backgroundSpines=override;await writeFile(path,JSON.stringify(invalid));await assert.rejects(prepareSource(path));
  }
}));
