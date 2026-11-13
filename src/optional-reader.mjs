import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {productName} from '../renderer/js/product-name.mjs';
import {PROCESS_TIMEOUT_MS,withProcessDeadline,terminateRenderer} from './process-deadline.mjs';

// Host-side glue only. All reader implementation and original assets live in
// modules/bookshelf. Default-disabled startup never imports that directory.
export const READER_FILES=['integration/reader-module.mjs','integration/reader-data.mjs','integration/preload.cjs','integration/bridge.js','renderer/index.html','renderer/js/app.js','renderer/css/style.css','renderer/pdf/pdf-lib.js',...['pdf','epub','txt','mobi','md'].map(name=>`src/services/${name}.mjs`)];

export function createOptionalReader(options) {
  const {root,dataDirectory,writeAtomic,parent}=options;
  const configuration=join(dataDirectory,'feature.json');
  let enabled=false,module,unavailable='',queue=Promise.resolve();
  const missing=()=>new Error(`未找到阅读器，请检查 ${root}`);
  const current=()=>({enabled,path:root,error:unavailable});
  const notify=()=>{
    const owner=parent();if(!owner||owner.isDestroyed())return;
    owner.setTitle(productName(enabled));
    options.onNameChanged?.(productName(enabled));
    owner.webContents.send('reader:changed',current());
  };
  async function load() {
    try {
      for(const file of READER_FILES)if(!(await stat(join(root,file))).isFile())throw missing();
      if(!module) {
        const implementation=await import(pathToFileURL(join(root,'integration','reader-module.mjs')).href);
        module=await implementation.createReader({...options,timeoutMs:options.timeoutMs??PROCESS_TIMEOUT_MS,withProcessDeadline,terminateRenderer,onLeave:kind=>{
          const owner=parent();if(owner&&!owner.isDestroyed())owner.webContents.send('reader:left',kind);
        }});
      }
      return module;
    }catch(error){console.warn('[reader]',error.message);throw missing();}
  }
  const ready=(async()=>{
    try {
      const data=JSON.parse(await readFile(configuration,'utf8'));
      if(data.enabled){await load();enabled=true;}
    }catch(error){if(error.code!=='ENOENT')unavailable=error.message;}
  })();
  return {
    ready,current,
    state:async()=>{await ready;return current();},
    attachWindow(owner){
      // Detach the reading view before native parent destruction. Waiting for
      // 'closed' can re-enter destruction of an attached WebContentsView.
      const dispose=()=>module?.dispose(owner);
      owner.on('close',dispose);
      owner.once('closed',()=>{owner.removeListener('close',dispose);dispose();});
      owner.webContents.once('did-finish-load',notify);
    },
    setEnabled(value) {
      const task=queue.catch(()=>{}).then(async()=>{
        await ready;
        if(value)await load();
        else await module?.unmount();
        await writeAtomic(configuration,JSON.stringify({enabled:!!value},null,2));
        enabled=!!value;unavailable='';notify();return current();
      });
      queue=task;return task;
    },
    async open(id,volumeFraction) {
      await ready;if(!enabled)throw new Error('阅读器尚未启用');
      let reader;
      try{reader=await load();}
      catch(error){await module?.unmount();enabled=false;unavailable=error.message;notify();throw error;}
      try{return await reader.open(id,volumeFraction);}
      catch(error){await reader.unmount();throw error;}
    },
    async invoke(event,command,args){
      await ready;if(!enabled||!module)throw new Error('阅读器尚未启用');
      return module.invoke(event,command,args);
    },
    dispose:()=>module?.dispose(),
    notify:text=>module?.notify?.(text),
    focus:()=>module?.focus?.(),
    shutdown:async()=>{await queue.catch(()=>{});await module?.unmount();},
  };
}
