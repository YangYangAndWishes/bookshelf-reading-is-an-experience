import assert from 'node:assert/strict';
import {rename} from 'node:fs/promises';
import {app} from 'electron';

export async function verifyReaderEntry({win,js,guest,wait,leave,ids}) {
  const [pdf,text] = ids;
  // Pause the real decoder after metadata was fetched. Simulate one corrupt image,
  // then let the generated title cover use the normal browser decoder.
  await js(`(${async function(pdf,text){
    const dev=window.__bookshelfDev, cover=document.getElementById('cover-overlay');
    const book=id=>dev.getBooks().find(b=>b.id===id);
    const image=()=>document.querySelector('#cover-content img');
    const ensure=(ok,msg)=>{if(!ok)throw Error(msg);};
    const original=HTMLImageElement.prototype.decode;
    let gate,seen,captured;
    HTMLImageElement.prototype.decode=async function(){
      if(gate&&this.alt==='封面'){
        const pending=gate;gate=null;captured=this.src;seen();await pending;
      }
      return original.call(this);
    };
    const pause=()=>{
      let release,reject;
      gate=new Promise((resolve,fail)=>{release=resolve;reject=fail});
      const waiting=new Promise(resolve=>{seen=resolve});
      return {release,reject,waiting};
    };
    try{
      let step=pause(),first=dev.openCover(book(pdf));await step.waiting;
      ensure(cover.classList.contains('hidden')&&document.getElementById('loading').classList.contains('hidden'),'Shelf obscured while cover was decoding');
      await dev.openCover(book(text));const title=image().src;
      ensure(!cover.classList.contains('hidden')&&image().naturalWidth>0,'Generated cover was shown before decode');
      step.release();await first;ensure(image().src===title,'Late cover replaced newer book');
      dev.closeCover();
      step=pause();first=dev.openCover(book(pdf));await step.waiting;
      window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));step.release();await first;
      ensure(cover.classList.contains('hidden'),'Cancelled cover reopened');
      step=pause();first=dev.openCover(book(pdf));await step.waiting;step.reject(Error('Test cover failed to decode'));await first;
      ensure(!cover.classList.contains('hidden')&&image().naturalWidth>0&&image().src!==captured,'Broken cover was not replaced with a decoded title image');
      ensure(getComputedStyle(document.getElementById('cover')).opacity==='1','Cover entered transparently');
      dev.closeCover();
    }finally{HTMLImageElement.prototype.decode=original;}
  }}) (${JSON.stringify(pdf)},${JSON.stringify(text)})`);

  const openCover=id=>js(`window.__bookshelfDev.openCover(window.__bookshelfDev.getBooks().find(b=>b.id===${JSON.stringify(id)}))`);
  const clickCover=()=>js("document.getElementById('cover').click();true");
  const coverVisible=()=>js("!document.getElementById('cover-overlay').classList.contains('hidden') && document.getElementById('loading').classList.contains('hidden')");
  await openCover(pdf);
  let views=0;
  const gate=(_event,contents)=>contents.once('dom-ready',()=>{
    if(!contents.getURL().includes('/modules/bookshelf/renderer/'))return;
    views++;
    contents.executeJavaScript(`{
      window.__pdfRender.renderTextLayer=()=>{window.__entryPending=true;return new Promise(()=>{});};
    }`).catch(()=>{});
  });
  app.on('web-contents-created',gate);
  try{
    await clickCover();await clickCover();
    const contents=await wait(()=>guest(),'pending reader');
    await wait(()=>contents.executeJavaScript('window.__entryPending'),'target spread gate');
    const view=win.contentView.children.find(v=>v.webContents===contents);
    assert.ok(!view.getVisible()||view.getBounds().x>=win.getContentSize()[0],'Unfinished native view obscured the host');
    assert.ok(await coverVisible());assert.equal(views,1);
    await js("window.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}));true");
    await wait(()=>!guest(),'cancelled reader detached');
  }finally{app.removeListener('web-contents-created',gate);}

  // The generated fixture lives in this test profile. Remove it temporarily
  // after opening its cover, then retry from that same cover.
  await openCover(text);
  const file=await js(`window.__bookshelfDev.getBooks().find(b=>b.id===${JSON.stringify(text)}).path`);
  await rename(file,file+'.offline');
  try{
    await clickCover();
    await wait(()=>js("document.getElementById('toast').textContent.includes('ENOENT') || document.getElementById('toast').textContent.includes('失败')"),'read error');
    await wait(()=>!guest(),'failed reader detached');
    assert.ok(await coverVisible());
  }finally{await rename(file+'.offline',file);}
  await clickCover();
  await wait(()=>guest()?.executeJavaScript('window.__mountedReaderReady===true'),'retry from cover');
  await leave();assert.ok(await coverVisible());
  await js('window.__bookshelfDev.closeCover()');
}
