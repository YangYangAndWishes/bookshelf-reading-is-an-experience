import assert from 'node:assert/strict';
import {app} from 'electron';
import {mkdir,writeFile,readFile,access} from 'node:fs/promises';
import {join} from 'node:path';

export async function runNavigationUiRegressions(win) {
  const root=join(app.getPath('userData'),'list-fixtures'),a=join(root,'订阅 A'),b=join(root,'取下 B');
  await mkdir(a,{recursive:true});await mkdir(b,{recursive:true});
  const paths={a,b,a1:join(a,'需要单独取下的书籍.txt'),a2:join(a,'保留的书籍_长文件名称用于验证省略号与完整信息提示.txt'),blocked:join(a,'需要解除黑名单.txt'),b1:join(b,'随文件夹取下_一.txt'),b2:join(b,'随文件夹取下_二.txt'),fresh:join(a,'暂停期间新增.txt')};
  for(const key of ['a1','a2','blocked','b1','b2'])await writeFile(paths[key],'测试正文\n'.repeat(100));
  const js=code=>win.webContents.executeJavaScript(code);
  const capture=async name=>{await js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});await writeFile(new URL('../.smoke-artifacts/'+name+'.png',import.meta.url),(await win.webContents.capturePage()).toPNG());};
  win.webContents.sendInputEvent({type:'mouseMove',x:0,y:0});
  await js(`(${async function(paths){
    const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),wait=async check=>{for(let i=0;i<250;i++){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw Error('Navigation state timeout');},assert=(value,message)=>{if(!value)throw Error(message);};
    window.__nav={paths,wait,assert};await dev.startupReady;
    assert($('main-scale-control').hidden,'Main scale should default hidden');assert(!$('folder-label'),'Folder label still present');
    assert(document.querySelector('.app-menu').children[1].id==='btn-file-list','File list not second menu item');
    const geometry=()=>JSON.stringify(dev.getBooks().map(book=>[book.id,book.layer,book.spineRealWidth,book.spineHeight,book.flowRegion]));
    const before=geometry(),baseline=$('shelf-frame').getBoundingClientRect();
    await dev.themeEditor.open('shelf');
    const number=$('theme-shelf-scale-number'),slider=$('theme-shelf-scale-slider');assert(number.value==='100'&&slider.value==='100','Default shared scale invalid');
    number.value='73';number.dispatchEvent(new Event('input'));assert(slider.value==='73','Number did not update slider');number.dispatchEvent(new Event('change'));
    await wait(()=>!$('theme-overlay').classList.contains('theme-busy'));assert(dev.getTheme().theme.shelf.widthScale===.73,'Builtin scale did not apply');
    slider.value='81';slider.dispatchEvent(new Event('input'));assert(number.value==='81','Slider did not update number');slider.dispatchEvent(new Event('change'));await wait(()=>!$('theme-overlay').classList.contains('theme-busy'));
    $('theme-show-shelf-scale').click();await wait(()=>!$('theme-overlay').classList.contains('theme-busy'));assert(!$('main-scale-control').hidden,'Show switch did not enable main scale');
    $('theme-close').click();$('zoom-slider').value='118';$('zoom-slider').dispatchEvent(new Event('input'));
    await wait(async()=>(await api.themeState()).theme.shelf.widthScale===1.18);
    const actual=$('shelf-frame').getBoundingClientRect();assert(Math.abs(actual.width/baseline.width-1.18)<.002&&Math.abs(actual.height/baseline.height-1.18)<.002,'Scale multiplied twice or distorted axes');assert(geometry()===before,'Scaling changed book layout');
    await dev.themeEditor.open('shelf');assert($('theme-shelf-scale-number').value==='118'&&$('theme-shelf-scale-slider').value==='118','Toolbar and editor scales differ');
    $('theme-close').click();$('shelf-jump-toggle').click();await wait(()=>!$('shelf-jump-toggle').disabled);assert((await api.themeState()).theme.shelf.jumpScroll===true,'Toolbar jump not saved');
    await dev.themeEditor.open('shelf');assert(document.querySelector('[aria-label="开启跳转"]').checked,'Editor jump out of sync');document.querySelector('[aria-label="开启跳转"]').click();await wait(()=>!$('theme-overlay').classList.contains('theme-busy'));assert(!$('shelf-jump-toggle').checked,'Editor jump not reflected in toolbar');
    $('theme-show-shelf-scale').click();await wait(()=>!$('theme-overlay').classList.contains('theme-busy'));assert($('main-scale-control').hidden,'Cannot hide main scale');$('theme-close').click();
    const custom=await api.themeSave({name:'独立倍率验证',shelf:{widthScale:.9}},true);await api.themePreferences({activeId:custom.id});await dev.themeEditor.reload();assert($('zoom-slider').value==='90','New theme did not supply its own single scale');
    await api.themePreferences({activeId:'simple'});await dev.themeEditor.reload();assert($('zoom-slider').value==='118','Switching back lost saved scale');await api.themeDelete(custom.id);
    dev.applyShelf(await api.scan(paths.a));dev.applyShelf(await api.scan(paths.b));dev.applyShelf(await api.removeItems({files:[paths.blocked]}));
    const selection=$('shelf-quick-jump');assert(selection.options.length===dev.getLayers().length+1,'Quick jump missing layers');
    const layer=dev.getLayers()[1];assert(selection.options[2].textContent.includes('第 2 层')&&selection.options[2].textContent.includes(layer.name),'Quick jump label missing number or plaque');
    selection.value=layer.id;selection.dispatchEvent(new Event('change'));
    const row=[...$('shelves').querySelectorAll(':scope > .shelf')].find(row=>row.dataset.layerId===layer.id),host=$('bookshelf'),top=row.getBoundingClientRect().top-host.getBoundingClientRect().top+host.scrollTop;
    assert(Math.abs(host.scrollTop-Math.min(top,host.scrollHeight-host.clientHeight))<1.1,'Quick jump did not align selected layer');
    $('btn-file-list').click();await wait(()=>!$('file-list-overlay').classList.contains('hidden'));
    const overlay=$('file-list-overlay');assert(overlay.querySelectorAll('.file-list-column').length===3,'File list is not three columns');assert([...overlay.querySelectorAll('[data-key]')].every(input=>input.checked),'Rows did not default checked');
    const cell=overlay.querySelector('tbody td:nth-child(2)');assert(getComputedStyle(cell).textOverflow==='ellipsis'&&getComputedStyle(cell).whiteSpace==='nowrap'&&cell.title,'Rows lack ellipsis and full tooltip');
    const controls=[...overlay.querySelectorAll('.settings-actions button')].map(button=>button.getBoundingClientRect()),panel=overlay.querySelector('.settings-panel').getBoundingClientRect();assert(Math.abs((controls[0].left+controls[1].right)/2-(panel.left+panel.width/2))<1,'Actions not centered');
    window.__nav.original=JSON.stringify(await api.restore());window.__nav.originalLists=JSON.stringify(await api.libraryLists());
    const sub=[...overlay.querySelectorAll('[data-subscription]')].find(input=>input.dataset.subscription===paths.a);sub.click();$('file-list-apply').click();await wait(()=>!$('confirm-overlay').classList.contains('hidden'));
    assert($('confirm-text').textContent.startsWith('即将执行操作：将取下书籍：'),'First confirmation text differs');assert($('confirm-text').textContent.includes('取消订阅（保留书籍）'),'First confirmation omitted subscription pause');
  }.toString()})(${JSON.stringify(paths)})`);
  await capture('file-list-first-confirmation');
  await js(`(async()=>{
    const api=window.bookshelf,nav=window.__nav,byId=id=>document.getElementById(id);
    byId('btn-confirm-cancel').click();await nav.wait(()=>!byId('file-list-apply').disabled);nav.assert(JSON.stringify(await api.restore())===nav.original&&JSON.stringify(await api.libraryLists())===nav.originalLists,'Cancel first confirmation changed data');
    byId('file-list-apply').click();await nav.wait(()=>!byId('confirm-overlay').classList.contains('hidden'));byId('btn-confirm-ok').click();await nav.wait(()=>byId('confirm-text').textContent==='确认后将执行。');
    nav.assert(JSON.stringify(await api.restore())===nav.original,'First confirmation already changed data');
  })()`);
  await capture('file-list-second-confirmation');
  await js(`(async()=>{
    const api=window.bookshelf,nav=window.__nav,$=id=>document.getElementById(id),{wait,assert,paths}=nav;
    $('btn-confirm-cancel').click();await wait(()=>!$('file-list-apply').disabled);assert(JSON.stringify(await api.restore())===nav.original&&JSON.stringify(await api.libraryLists())===nav.originalLists,'Cancel second confirmation changed data');
    nav.commit=async()=>{$('file-list-apply').click();await wait(()=>!$('confirm-overlay').classList.contains('hidden'));$('btn-confirm-ok').click();await wait(()=>$('confirm-text').textContent==='确认后将执行。'&&!$('confirm-overlay').classList.contains('hidden'));$('btn-confirm-ok').click();await wait(()=>$('file-list-overlay').classList.contains('hidden'));};
    await nav.commit();assert(JSON.stringify(await api.restore())===nav.original,'Pausing subscription took books off shelf');assert((await api.libraryLists()).subscribed[paths.a]===false,'Pause state not saved');
  })()`);
  await writeFile(paths.fresh,'暂停订阅的新文件\n');
  await js(`(async()=>{
    const api=window.bookshelf,dev=window.__bookshelfDev,nav=window.__nav,$=id=>document.getElementById(id),{wait,assert,paths}=nav;
    let synced=await api.syncFolders();assert(!synced.pendingNew.some(group=>group.folder===paths.a),'Paused folder still checked for new files');
    $('btn-file-list').click();await wait(()=>!$('file-list-overlay').classList.contains('hidden'));
    const subscription=[...$('file-list-overlay').querySelectorAll('[data-subscription]')].find(input=>input.dataset.subscription===paths.a);assert(!subscription.checked,'Reopen lost paused state');subscription.click();await nav.commit();
    synced=await api.syncFolders();assert(synced.pendingNew.some(group=>group.folder===paths.a&&group.files.includes(paths.fresh)),'Resumed folder did not detect new file');
    $('btn-file-list').click();await wait(()=>!$('file-list-overlay').classList.contains('hidden'));
    const lists=await api.libraryLists(),id=lists.books.find(book=>book.path===paths.a1).id;
    for(const [key,value]of [['books',id],['folders',paths.b],['blacklist',paths.blocked]])[...$('file-list-overlay').querySelectorAll('[data-key]')].find(input=>input.dataset.key===key&&input.value===value).click();
  })()`);
  await capture('file-list-dialog');
  await js(`(async()=>{
    const nav=window.__nav,api=window.bookshelf,$=id=>document.getElementById(id);$('file-list-apply').click();await nav.wait(()=>!$('confirm-overlay').classList.contains('hidden'));
    const text=$('confirm-text').textContent;for(const name of ['需要单独取下的书籍.txt','随文件夹取下_一.txt','随文件夹取下_二.txt'])nav.assert(text.includes(name),'Take-off summary missing '+name);
    $('btn-confirm-ok').click();await nav.wait(()=>$('confirm-text').textContent==='确认后将执行。');$('btn-confirm-ok').click();await nav.wait(()=>$('file-list-overlay').classList.contains('hidden'));
    const after=await api.restore(),lists=await api.libraryLists();nav.assert(!after.books.some(book=>[nav.paths.a1,nav.paths.b1,nav.paths.b2].includes(book.path))&&after.books.some(book=>book.path===nav.paths.a2),'Take-off file/folder behavior changed');nav.assert(!lists.folders.includes(nav.paths.b)&&!lists.blacklist.some(book=>book.path===nav.paths.blocked),'Folder removal or unblock not applied');
    let rejected=false;try{await api.applyLibraryLists({books:['arbitrary-file'],folders:[],blacklist:[]});}catch{rejected=true;}nav.assert(rejected&&JSON.stringify(await api.restore())===JSON.stringify(after),'Invalid selection changed library');
  })()`);
  for(const key of ['a1','a2','blocked','b1','b2','fresh'])await access(paths[key]);
  const persisted=JSON.parse(await readFile(join(app.getPath('userData'),'.smoke-store','bookshelf-folders.json'),'utf8'));
  assert.ok(!persisted.folders.includes(b)&&!persisted.unsubscribed.includes(a));
  await js("window.__bookshelfDev.themeEditor.open('shelf')");await capture('unified-scale-settings');
  await js("document.getElementById('theme-close').click()");
  return {unifiedScale:true,numberSliderSync:true,defaultHidden:true,showSwitch:true,noDoubleMultiplier:true,persistentPerTheme:true,unchangedBookGeometry:true,jumpToggleSync:true,quickJump:true,threeColumns:true,ellipsis:true,twoConfirmations:true,cancelBothPreservesData:true,pauseKeepsBooks:true,pauseStopsScanning:true,resume:true,takeOffFolder:true,unblock:true,originalFilesPreserved:true,invalidInputRejected:true};
}
