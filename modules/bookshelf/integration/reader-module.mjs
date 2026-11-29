import { WebContentsView } from 'electron';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { createReaderData } from './reader-data.mjs';

export async function createReader({root,dataDirectory,parent,getBook,writeAtomic,parseText,onParseFailure,backgroundThrottling=true,timeoutMs,withProcessDeadline,terminateRenderer,capturePresentedFrame}) {
  if(typeof withProcessDeadline!=='function'||typeof terminateRenderer!=='function')throw Error('阅读器缺少进程监督接口');
  const data=createReaderData(dataDirectory,writeAtomic);
  let session,opening=false;
  const pending=new Set();
  const descriptor=id=>{
    const book=getBook(id);if(!book||book.descriptor?.decoration)throw new Error('这本书已不在书架上');return book;
  };
  const measure=()=>{
    const owner=parent();if(!session||!owner||owner.isDestroyed())return;
    const [width,height]=owner.getContentSize();
    // Keep a live compositor surface at its final size, clipped by the owner until ready.
    session.sizeKey=width+"x"+height;
    session.view.setBounds({x:session.initializing?width:0,y:0,width,height});
  };
  async function snapshot() {
    if(!session)return {folders:[],layers:[],books:[]};
    const book=descriptor(session.id),raw=book.descriptor,annotation=await data.annotations(raw);
    const layer={id:raw.layer||'reader-layer',name:'书架',group:raw.group||'reader-group',style:{}};
    return {folders:[],layers:[layer],books:[{...raw,...annotation,layer:layer.id,spineDataUrl:book.spineDataUrl||null,volumeDataUrls:book.volumeDataUrls||null}]};
  }
  async function unmount() {
    const previous=session;if(!previous)return data.flush();
    previous.signal?.removeEventListener('abort',previous.cancel);
    previous.parsing.abort();
    session=null;
    const owner=previous.owner;owner.removeListener('resize',measure);
    for(const event of ['show','hide','minimize','restore'])owner.removeListener(event,previous.visibility);
    if(!owner.isDestroyed())owner.contentView.removeChildView(previous.view);
    if(!previous.view.webContents.isDestroyed())previous.view.webContents.close();
    await data.flush();
    if(!session&&!owner.isDestroyed()&&!previous.initializing)owner.webContents.focus();
  }
  async function command(event,name,args=[]) {
    if(!session || event.sender!==session.view.webContents || !event.senderFrame || event.senderFrame!==event.sender.mainFrame)throw new Error('无效的阅读器会话');
    const pageURL=new URL(event.senderFrame.url);pageURL.hash='';
    if(pageURL.href!==pathToFileURL(join(root,'renderer','index.html')).href)throw new Error('无效的阅读器页面');
    const [first,second]=args;
    if(name==='mount'){
      const {volumeFraction}=session;return {book:(await snapshot()).books[0],volumeFraction};
    }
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
      const current=session;
      current.leaving=true;
      setImmediate(()=>{if(session===current)unmount().catch(error=>console.warn('[reader]',error.message));});return true;
    }
    throw new Error('阅读器不支持此操作');
  }
  return {
    async open(id,volumeFraction,signal) {
      if(opening)throw new Error('阅读器正在打开书籍，请稍候');
      opening=true;
      let current;
      try {
        descriptor(id);await unmount();const owner=parent();if(!owner||owner.isDestroyed())throw new Error('书架窗口已关闭');
        if(signal?.aborted)return false;
        const view=new WebContentsView({webPreferences:{preload:join(root,'integration','preload.cjs'),contextIsolation:true,nodeIntegration:false,sandbox:true,backgroundThrottling:false}});
        current={view,owner,id,signal,parsing:new AbortController(),initializing:true,volumeFraction:Number.isFinite(volumeFraction)?Math.max(0,Math.min(1,volumeFraction)):null};
        // Chromium can classify an attached, visible WebContentsView as hidden.
        // Throttling that lifecycle also suspends its async reading operations.
        // Use the real owner visibility instead; preserve background pausing
        // when the bookshelf is actually hidden/minimized, and release on show.
        current.visibility=()=>{
          if(!owner.isDestroyed()&&!view.webContents.isDestroyed())view.webContents.setBackgroundThrottling(!current.initializing&&backgroundThrottling&&(owner.isMinimized()||!owner.isVisible()));
        };
        session=current;
        current.cancel=()=>{if(session===current)unmount().catch(error=>console.warn('[reader]',error.message));};
        signal?.addEventListener('abort',current.cancel,{once:true});
        for(const event of ['show','hide','minimize','restore'])owner.on(event,current.visibility);
        measure();owner.contentView.addChildView(view);owner.on('resize',measure);
        view.webContents.on('preload-error',(_event,_path,error)=>console.error('[reader preload]',error));
        view.webContents.on('console-message',(...args)=>{const event=args[0];const level=event?.level??args[1],message=event?.message??args[2];if(level===3||level==='error')console.error('[reader renderer]',message);});
        view.webContents.setWindowOpenHandler(()=>({action:'deny'}));
        view.webContents.on('will-navigate',event=>event.preventDefault());
        view.webContents.on('render-process-gone',(_event,details)=>{
          if(session!==current||current.timedOut)return;
          unmount().then(()=>{if(details.reason!=='clean-exit')onParseFailure?.('阅读器解析进程异常退出，请重试。');}).catch(()=>{});
        });
        async function prepare(){
          const contents=view.webContents;
          await contents.loadFile(join(root,'renderer','index.html'));
          const bridge=await readFile(join(root,'integration','bridge.js'),'utf8');
          if(session!==current)throw new Error('阅读器已关闭');
          // Reapply after navigation: a newly clipped Chromium surface can otherwise
          // suspend PDF.js animation frames even with the initial preference disabled.
          contents.setBackgroundThrottling(false);
          let paintTimer,preparing=true;
          const paint=async()=>{
            if(!preparing||contents.isDestroyed())return;
            try{await contents.capturePage();}
            catch(error){if(preparing&&!contents.isDestroyed()&&error.message!=='UnknownVizError')console.warn('[reader paint]',error.message);}
            if(preparing)paintTimer=setTimeout(paint,16);
          };
          paint();
          try {
            let layout=current.sizeKey;
            await contents.executeJavaScript(bridge);
            while(session===current){
              if(layout!==current.sizeKey){
                layout=current.sizeKey;
                await contents.executeJavaScript('window.__prepareMountedSpread()');
              }
              await capturePresentedFrame(contents);
              if(session!==current)break;
              measure();
              if(layout!==current.sizeKey)continue;
              current.initializing=false;
              measure();
              view.setVisible(true);
              contents.focus();
              current.visibility();
              await contents.executeJavaScript("window.__mountedReaderStage='ready';window.__mountedReaderReady=true");
              return;
            }
            throw new Error('阅读器已关闭');
          }finally{
            preparing=false;
            clearTimeout(paintTimer);
          }
        }
        const closed=new Promise((_,reject)=>current.parsing.signal.addEventListener('abort',()=>reject(new Error('阅读器已关闭')),{once:true}));
        await withProcessDeadline(()=>Promise.race([prepare(),closed]),{timeoutMs,label:'阅读器初始化',terminate:error=>{
          current.timedOut=true;current.parsing.abort();
          terminateRenderer(view.webContents,owner.webContents);
          onParseFailure?.(error.message+'，请重试。');
        }});
        if(!session||session.view!==view)throw new Error('阅读器已关闭');
        return true;
      }catch(error){if(current&&session===current)await unmount();if(signal?.aborted||current?.leaving)return false;throw error;}
      finally{opening=false;}
    },
    invoke(event,name,args) {
      const task=command(event,name,args);pending.add(task);task.then(()=>pending.delete(task),()=>pending.delete(task));return task;
    },
    notify(text){if(session&&!session.view.webContents.isDestroyed())session.view.webContents.send('ui:toast',text);},
    focus(){if(session&&!session.initializing&&!session.view.webContents.isDestroyed())session.view.webContents.focus();},
    async unmount(){session?.parsing.abort();await Promise.allSettled([...pending]);return unmount();},
    dispose(owner){if(!owner||session?.owner===owner)unmount().catch(()=>{});},
  };
}
