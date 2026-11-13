import assert from 'node:assert/strict';
import {app} from 'electron';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join} from 'node:path';

export async function runVolumePagesUiRegressions(win){
  const result=await win.webContents.executeJavaScript(`(${async function(){
    const dev=window.__bookshelfDev,api=window.bookshelf,$=id=>document.getElementById(id);
    const assert=(ok,text)=>{if(!ok)throw Error('Volume pages: '+text)};
    const wait=async check=>{for(let i=0;i<200;i++){if(await check())return;await new Promise(r=>setTimeout(r,20))}throw Error('Volume pages timed out')};
    const book=dev.getBooks().find(b=>!b.decoration);
    dev.applyShelf(await api.setSpineStyle(book.id,{mode:'color',pages:1000,volumes:{enabled:false}}));
    dev.openSettings(null,dev.getBooks().find(b=>b.id===book.id));$('btn-spine-volumes').click();
    $('vol-enabled').checked=true;$('vol-enabled').dispatchEvent(new Event('change'));
    $('vol-count-number').value='3';$('vol-count-number').dispatchEvent(new Event('change'));
    const ranges=()=>[...document.querySelectorAll('#vol-list .vol-page-range')].map(el=>el.textContent);
    const preview=()=>[...document.querySelectorAll('#vol-preview .sub-spine')].map(el=>parseFloat(el.style.width));
    assert($('vol-start-pages').value==='334，668','Default starts are not evenly distributed');
    assert(!document.querySelector('#vol-list input'),'Individual volume width is still editable');
    assert(JSON.stringify(ranges())===JSON.stringify(['第 1–333 页','第 334–667 页','第 668–1000 页']),'Default page ranges are incorrect');
    const initial=JSON.stringify(preview());
    $('vol-start-pages').value='701，101';
    assert(JSON.stringify(preview())===initial,'Unconfirmed typing changed the preview');
    $('btn-vol-start-confirm').click();
    assert($('vol-start-pages').value==='101，701','Mixed/unsorted input was not sorted');
    const selected=ranges();
    assert(JSON.stringify(selected)===JSON.stringify(['第 1–100 页','第 101–700 页','第 701–1000 页']),'Confirmed ranges are incorrect');
    const widths=preview();assert(widths[1]>widths[2]&&widths[2]>widths[0],'Confirmed page counts did not resize the preview');
    assert(!(await api.restore()).books.find(b=>b.id===book.id).volumes.enabled,'Confirming a preview saved the book prematurely');
    for(const value of ['100;700','100, 700','100，700，','100,100','0,700','100,1001','100','1e2,700']){
      $('vol-start-pages').value=value;$('btn-vol-start-confirm').click();
      assert($('toast').textContent==='请按正确格式输入','Incorrect invalid-format message');
      assert($('vol-start-pages').value==='334，668','Invalid input did not reset to defaults');
      assert(JSON.stringify(ranges())===JSON.stringify(selected),'Invalid input changed the accepted ranges');
    }
    $('vol-start-pages').value='100;700';$('btn-vol-save').click();
    assert(!$('volumes-overlay').classList.contains('hidden'),'Footer confirmation accepted invalid input');
    $('vol-start-pages').value='701,101';$('btn-vol-start-confirm').click();
    $('btn-vol-save').click();
    const sleeve=$('spine-preview'),parts=[...sleeve.querySelectorAll('.sub-spine')];
    assert(parts.length===3&&sleeve.classList.contains('spine-split'),'Main settings preview omitted the accepted volumes');
    const outer=sleeve.getBoundingClientRect(),inner=sleeve.querySelector('.vol-inner').getBoundingClientRect();
    assert(Math.abs(outer.width/outer.height-parseFloat(sleeve.style.width)/parseFloat(sleeve.style.height))<1e-5&&Math.abs(parts.at(-1).getBoundingClientRect().right-inner.right)<.1,'Volume preview distorts or clips the sleeve');
    $('btn-settings-save').click();await wait(()=>$('settings-overlay').classList.contains('hidden'));
    const saved=(await api.restore()).books.find(b=>b.id===book.id);
    assert(JSON.stringify(saved.volumes.startPages)==='[1,101,701]','Page starts were not persisted');
    const storedWidths=saved.volumes.items.map(item=>item.w);
    assert(storedWidths[1]>storedWidths[2]&&storedWidths[2]>storedWidths[0]&&storedWidths.every(w=>w>=3),'Stored rendering widths are invalid');
    assert(JSON.stringify(storedWidths)!=='[100,600,300]','Page counts were stored as rendering widths');
    const before=JSON.stringify(saved);let rejected=false;
    try{await api.setSpineStyle(book.id,{mode:'color',pages:1000,volumes:{...saved.volumes,startPages:[1,701,101]}})}catch{rejected=true}
    assert(rejected&&JSON.stringify((await api.restore()).books.find(b=>b.id===book.id))===before,'Invalid IPC changed the saved book');
    const independentWidths=[12.5,28.25,49.75];
    dev.applyShelf(await api.setSpineStyle(book.id,{mode:'color',pages:1000,volumes:{...saved.volumes,items:saved.volumes.items.map((item,i)=>({...item,w:independentWidths[i]}))}}));
    const independent=(await api.restore()).books.find(b=>b.id===book.id);
    assert(JSON.stringify(independent.volumes.startPages)==='[1,101,701]'&&JSON.stringify(independent.volumes.items.map(item=>item.w))===JSON.stringify(independentWidths),'Rendering widths rewrote page starts or lost precision');
    dev.openSettings(null,dev.getBooks().find(b=>b.id===book.id));$('btn-spine-volumes').click();
    $('btn-vol-save').click();$('btn-settings-save').click();await wait(()=>$('settings-overlay').classList.contains('hidden'));
    assert(JSON.stringify((await api.restore()).books.find(b=>b.id===book.id).volumes.items.map(item=>item.w))===JSON.stringify(independentWidths),'Confirming unchanged page starts recalculated stored widths');
    dev.openSettings(null,dev.getBooks().find(b=>b.id===book.id));$('btn-spine-volumes').click();
    assert($('vol-start-pages').value==='101，701'&&JSON.stringify(ranges())===JSON.stringify(selected),'Reopening lost page ranges');
    $('vol-count-number').value='1';$('vol-count-number').dispatchEvent(new Event('change'));
    assert($('vol-start-pages').disabled&&ranges()[0]==='第 1–1000 页','One-volume boundary is invalid');
    $('btn-vol-cancel').click();$('btn-settings-cancel').click();
    return {id:book.id,checks:{readOnlyRanges:true,defaultStarts:true,mixedCommas:true,numericSort:true,confirmPreview:true,invalidReset:true,persistence:true,independentWidths:true,ipcValidation:true,reopen:true,singleVolume:true}};
  }.toString()})()`);
  const saved=JSON.parse(await readFile(join(app.getPath('userData'),'.smoke-store','bookshelf-shelf.json'),'utf8')).spines.find(b=>b.id===result.id);
  assert.deepEqual(saved.volumes.startPages,[1,101,701]);
  assert.ok(saved.volumes.items.every(item=>item.w>=3));
  await win.webContents.executeJavaScript(`(()=>{const dev=window.__bookshelfDev;dev.openSettings(null,dev.getBooks().find(b=>b.id===${JSON.stringify(result.id)}))})()`);
  await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  const artifacts=new URL('../.smoke-artifacts/',import.meta.url);await mkdir(artifacts,{recursive:true});
  await writeFile(new URL('spine-split-settings.png',artifacts),(await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("document.getElementById('btn-spine-volumes').click()");
  await win.webContents.executeJavaScript('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
  await writeFile(new URL('volume-pages.png',artifacts),(await win.webContents.capturePage()).toPNG());
  await win.webContents.executeJavaScript("document.getElementById('btn-vol-cancel').click();document.getElementById('btn-settings-cancel').click()");
  await win.webContents.executeJavaScript(`(${async function(id){
    const api=window.bookshelf,dev=window.__bookshelfDev,$=id=>document.getElementById(id),indices=[0,11,12,198];
    const assert=(ok,text)=>{if(!ok)throw Error('Volume image UI: '+text)};
    const wait=async check=>{for(let i=0;i<400;i++){if(await check())return;await new Promise(r=>setTimeout(r,20));}throw Error('Volume image UI timed out: '+$('settings-hint')?.textContent)};
    dev.applyShelf(await api.setSpineStyle(id,{mode:'color',pages:99999,volumes:{enabled:true,count:199,items:Array.from({length:199},()=>({w:1}))}}));
    const open=()=>{dev.openSettings(null,dev.getBooks().find(b=>b.id===id));$('btn-spine-volumes').click();};
    const canvas=document.createElement('canvas');canvas.width=2;canvas.height=2;
    const first=canvas.toDataURL();canvas.getContext('2d').fillRect(0,0,2,2);const second=canvas.toDataURL();
    const input=$('vol-image-input');
    // Supply the file-picker result; the application still runs its actual
    // per-volume selection, FileReader, dialog save and IPC persistence.
    input.click=()=>{};
    const upload=async(index,data)=>{
      document.querySelectorAll('#vol-list .vol-image')[index].click();
      const transfer=new DataTransfer();transfer.items.add(new File([await (await fetch(data)).blob()],'volume.png',{type:'image/png'}));
      input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
      await wait(()=>document.querySelectorAll('#vol-list .vol-image-name')[index].textContent==='已选新图片');
    };
    const save=async()=>{$('btn-vol-save').click();$('btn-settings-save').click();await wait(()=>$('settings-overlay').classList.contains('hidden'));};
    try {
      open();assert(document.querySelectorAll('#vol-list .vol-image').length===199,'last volume missing');
      for(const index of indices)await upload(index,first);await save();
      open();for(const index of indices)assert(document.querySelectorAll('#vol-list .vol-image-name')[index].textContent==='有图片','reopen lost image '+index);
      await upload(12,second);await save();
      const saved=(await api.restore()).books.find(b=>b.id===id);
      const imageBytes=async url=>Array.from(new Uint8Array(await (await fetch(url)).arrayBuffer())).join(',');
      for(const index of indices)assert(await imageBytes(saved.volumeDataUrls[index])===await imageBytes(index===12?second:first),'replacement changed another volume '+index);
    }finally{delete input.click;}
  }.toString()})(${JSON.stringify(result.id)})`);
  result.checks.volumeImageUpload=[1,12,13,199];result.checks.volumeImageReopen=true;result.checks.volumeImageReplace=true;
  return result.checks;
}
