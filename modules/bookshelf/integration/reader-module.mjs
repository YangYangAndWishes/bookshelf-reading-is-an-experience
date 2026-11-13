import { WebContentsView } from 'electron';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createReaderData } from './reader-data.mjs';

export async function createReader({root,dataDirectory,parent,getBook,writeAtomic,onLeave,parseText,onParseFailure,backgroundThrottling=true,timeoutMs,withProcessDeadline,terminateRenderer}) {
  if(typeof withProcessDeadline!=='function'||typeof terminateRenderer!=='function')throw Error('阅读器缺少进程监督接口');
  const data=createReaderData(dataDirectory,writeAtomic);
  let session,opening=false;
  const pending=new Set();
  const descriptor=id=>{
    const book=getBook(id);if(!book||book.descriptor?.decoration)throw new Error('这本书已不在书架上');return book;
  };
  const measure=()=>{
    const owner=parent();if(!session||!owner||owner.isDestroyed())return;
    const [width,height]=owner.getContentSize();session.view.setBounds({x:0,y:0,width,height});
  };
  async function snapshot() {
    if(!session)return {folders:[],layers:[],books:[]};
    const book=descriptor(session.id),raw=book.descriptor,annotation=await data.annotations(raw);
    const layer={id:raw.layer||'reader-layer',name:'书架',group:raw.group||'reader-group',style:{}};
    return {folders:[],layers:[layer],books:[{...raw,...annotation,layer:layer.id,spineDataUrl:book.spineDataUrl||null,volumeDataUrls:book.volumeDataUrls||null}]};
  }
  async function unmount(kind) {
    const previous=session;if(!previous)return;
    previous.parsing.abort();
    session=null;
    const owner=previous.owner;owner.removeListener('resize',measure);
    for(const event of ['show','hide','minimize','restore'])owner.removeListener(event,previous.visibility);
    if(!owner.isDestroyed())owner.contentView.removeChildView(previous.view);
    if(!previous.view.webContents.isDestroyed())previous.view.webContents.close();
    await data.flush();
    if(!owner.isDestroyed()){owner.webContents.focus();if(kind)onLeave(kind);}
  }
  async function command(event,name,args=[]) {
    if(!session || event.sender!==session.view.webContents || !event.senderFrame || event.senderFrame!==event.sender.mainFrame)throw new Error('无效的阅读器会话');
    const pageURL=new URL(event.senderFrame.url);pageURL.hash='';
    if(pageURL.href!==pathToFileURL(join(root,'renderer','index.html')).href)throw new Error('无效的阅读器页面');
    const [first,second]=args;
    if(name==='mount')return {book:(await snapshot()).books[0],volumeFraction:session.volumeFraction};
    if(name==='snapshot')return snapshot();
    if(name==='settings')return data.settings();
    if(name==='settings:set')return data.run(async()=>{if(Number.isFinite(first?.epubFontIndex))await data.saveSettings({epubFontIndex:Math.max(0,Math.min(6,Math.round(first.epubFontIndex)))});return true;});
    if(name==='annotations') {
      if(first!==session.id)throw new Error('不能修改未打开书籍的标注');
      return data.run(async()=>{await data.saveAnnotations(descriptor(first).descriptor,second);return snapshot();});
    }
    if(name==='book'||name==='pdf') {
      if(first!==session.id)throw new Error('不能读取未打开的书籍');
      const book=descriptor(first);
      if(name==='pdf')return book.type==='pdf'?readFile(book.path,{signal:session.parsing.signal}):null;
      if(book.type==='pdf')return {id:first,type:'pdf',pageCount:book.meta?.pageCount||book.descriptor.pageCount||0,flows:null,coverDataUrl:null};
      const current=session;
      current.text ||= await parseText(book.path,book.type,current.parsing.signal);
      if(session!==current)throw new Error('阅读器已关闭');
      return {...current.text,id:first,type:book.type};
    }
    if(name==='capture') {
      const view=session.view.webContents,[width,height]=session.owner.getContentSize();
      const rect=first&&Number.isFinite(first.x)&&Number.isFinite(first.y)&&first.width>0&&first.height>0?{x:Math.max(0,Math.round(first.x)),y:Math.max(0,Math.round(first.y)),width:Math.min(width,Math.round(first.width)),height:Math.min(height,Math.round(first.height))}:undefined;
      return (await view.capturePage(rect)).toDataURL();
    }
    if(name==='excerpts:state')return data.excerptsState();
    if(name==='excerpts:create')return data.run(()=>data.createExcerpt(first));
    if(name==='excerpts:select')return data.run(()=>data.selectExcerpt(first));
    if(name==='excerpts:append')return data.run(()=>data.appendExcerpt(String(first||'')));
    if(name==='excerpts:image')return data.run(()=>data.saveExcerptImage(first));
    if(name==='leave') {
      // Let the original closeBook handler finish its own cleanup first.
      setImmediate(()=>unmount(first==='shelf'?'shelf':'cover').catch(error=>console.warn('[reader]',error.message)));return true;
    }
    throw new Error('阅读器不支持此操作');
  }
  return {
    async open(id,volumeFraction) {
      if(opening)throw new Error('阅读器正在打开书籍，请稍候');
      opening=true;
      try {
        descriptor(id);await unmount();const owner=parent();if(!owner||owner.isDestroyed())throw new Error('书架窗口已关闭');
        const view=new WebContentsView({webPreferences:{preload:join(root,'integration','preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
        const current={view,owner,id,parsing:new AbortController(),initializing:true,volumeFraction:Number.isFinite(volumeFraction)?Math.max(0,Math.min(1,volumeFraction)):null};
        // Chromium can classify an attached, visible WebContentsView as hidden.
        // Throttling that lifecycle also suspends its async reading operations.
        // Use the real owner visibility instead; preserve background pausing
        // when the bookshelf is actually hidden/minimized, and release on show.
        current.visibility=()=>{
          if(!owner.isDestroyed()&&!view.webContents.isDestroyed())view.webContents.setBackgroundThrottling(!current.initializing&&backgroundThrottling&&(owner.isMinimized()||!owner.isVisible()));
        };
        session=current;
        for(const event of ['show','hide','minimize','restore'])owner.on(event,current.visibility);
        owner.contentView.addChildView(view);owner.on('resize',measure);
        measure();
        view.webContents.on('preload-error',(_event,_path,error)=>console.error('[reader preload]',error));
        view.webContents.on('console-message',(...args)=>{const event=args[0];const level=event?.level??args[1],message=event?.message??args[2];if(level===3||level==='error')console.error('[reader renderer]',message);});
        view.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        view.webContents.on('will-navigate',event=>event.preventDefault());
        view.webContents.on('render-process-gone',(_event,details)=>{
          if(session!==current||current.timedOut)return;
          unmount('cover').then(()=>{if(details.reason!=='clean-exit')onParseFailure?.('阅读器解析进程异常退出，已返回书架。');}).catch(()=>{});
        });
        await withProcessDeadline(async()=>{
        await view.webContents.loadFile(join(root,'renderer','index.html'));
        if(session!==current)throw new Error('阅读器已关闭');
        const bridge=await readFile(join(root,'integration','bridge.js'),'utf8');
        if(session!==current)throw new Error('阅读器已关闭');
        // PDF.js schedules the cover render with requestAnimationFrame. A new
        // or occluded view can have no frames yet; waiting for that render
        // before showing/focusing the reader otherwise creates a mount cycle.
        // Initialization runs unthrottled. Afterwards the owner's real
        // visibility controls background pausing; the PDF engine/UI stay intact.
        view.webContents.setBackgroundThrottling(false);
        let initializing=true,paintTimer;
        const paint=async()=>{
          if(!initializing||view.webContents.isDestroyed())return;
          // A hidden/new view may still lack compositor frames even with
          // throttling disabled. Drive presentation while the original bridge
          // waits for PDF.js, without changing PDF quality.
          try{await view.webContents.capturePage();}catch(error){if(initializing&&!view.webContents.isDestroyed())console.warn('[reader paint]',error.message);}
          if(initializing)paintTimer=setTimeout(paint,16);
        };
        paint();
        try { await view.webContents.executeJavaScript(bridge); }
        finally {
          initializing=false;clearTimeout(paintTimer);
          current.initializing=false;current.visibility();
        }
        },{timeoutMs,label:'阅读器初始化',terminate:error=>{
          current.timedOut=true;current.parsing.abort();
          terminateRenderer(view.webContents,owner.webContents);
          onParseFailure?.(error.message+'，已返回书架。');
        }});
        if(!session||session.view!==view)throw new Error('阅读器已关闭');
        measure();view.setVisible(true);view.webContents.focus();
        return true;
      }catch(error){await unmount();throw error;}
      finally{opening=false;}
    },
    invoke(event,name,args) {
      const task=command(event,name,args);pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));return task;
    },
    notify(text){if(session&&!session.view.webContents.isDestroyed())session.view.webContents.send('ui:toast',text);},
    focus(){if(session&&!session.view.webContents.isDestroyed())session.view.webContents.focus();},
    async unmount(){session?.parsing.abort();await Promise.allSettled([...pending]);return unmount();},
    dispose(owner){if(!owner||session?.owner===owner)unmount().catch(()=>{});},
  };
}
