// Keep the existing theme-editor chrome and type. Three independent lists
// share a header and centered Apply/Cancel actions; path detail lives in titles.
export function mountFileListDialog(api,applyShelf,confirm,entry) {
  const overlay=document.createElement('div');overlay.id='file-list-overlay';overlay.className='overlay hidden';
  overlay.innerHTML=`<div class="overlay-backdrop"></div><section class="settings-panel file-list-panel" role="dialog" aria-modal="true" aria-labelledby="file-list-title">
    <h2 id="file-list-title">文件列表</h2><div class="file-list-columns"></div><p class="file-list-error" role="status" hidden></p>
    <div class="settings-actions"><button id="file-list-apply" class="btn btn-primary">应用</button><button id="file-list-cancel" class="btn">取消</button></div></section>`;
  document.body.append(overlay);
  const columns=overlay.querySelector('.file-list-columns'),error=overlay.querySelector('[role=status]'),apply=overlay.querySelector('#file-list-apply'),cancel=overlay.querySelector('#file-list-cancel');
  let current,busy=false;
  const close=()=>{if(busy)return;overlay.classList.add('hidden');(entry.closest('details')?.querySelector('summary')||entry).focus();};
  cancel.onclick=close;overlay.querySelector('.overlay-backdrop').onclick=close;
  overlay.addEventListener('keydown',event=>{event.stopPropagation();if(event.key==='Escape'){event.preventDefault();close();}if(event.key==='Tab'){const controls=[...overlay.querySelectorAll('input,button')].filter(input=>!input.disabled);if((event.shiftKey&&document.activeElement===controls[0])||(!event.shiftKey&&document.activeElement===controls.at(-1))){event.preventDefault();(event.shiftKey?controls.at(-1):controls[0]).focus();}}});
  function renderList(key,title,headings,items,values) {
    const section=document.createElement('section');section.className='file-list-column';section.dataset.list=key;
    const heading=document.createElement('h3');heading.textContent=title;section.append(heading);
    const scroll=document.createElement('div');scroll.className='file-list-scroll';section.append(scroll);
    const table=document.createElement('table'),thead=document.createElement('thead'),header=document.createElement('tr');
    for(const label of ['勾选',...headings]){const th=document.createElement('th');th.textContent=label;header.append(th);}thead.append(header);table.append(thead);
    const body=document.createElement('tbody');table.append(body);scroll.append(table);
    for(const item of items){
      const row=document.createElement('tr'),cell=document.createElement('td'),check=document.createElement('input');check.type='checkbox';check.checked=true;check.dataset.key=key;check.value=key==='folders'?item:key==='books'?item.id:item.path;
      const text=values(item);check.setAttribute('aria-label',text.join('；'));row.title=text.join('\n');cell.append(check);row.append(cell);
      if(key==='folders'){
        const subscriptionCell=document.createElement('td'),subscription=document.createElement('input');subscription.type='checkbox';subscription.checked=current.subscribed[item];subscription.dataset.subscription=item;subscription.setAttribute('aria-label','订阅 '+item);subscriptionCell.append(subscription);row.append(subscriptionCell);
      }
      for(const value of text){const td=document.createElement('td');td.textContent=value;td.title=value;row.append(td);}body.append(row);
    }
    if(!items.length){const row=document.createElement('tr'),cell=document.createElement('td');cell.colSpan=headings.length+1;cell.className='file-list-empty';cell.textContent='暂无项目';row.append(cell);body.append(row);}
    columns.append(section);
  }
  entry.onclick=async()=>{
    if(busy)return;busy=true;entry.disabled=true;
    try{
      current=await api.libraryLists();columns.replaceChildren();error.hidden=true;
      renderList('books','上架书籍列表',['文件名','所属文件夹','书架层'],current.books,item=>[item.fileName,item.folder,item.layer.number?`第 ${item.layer.number} 层 · ${item.layer.name}`:item.layer.name]);
      renderList('folders','订阅文件夹列表',['订阅','文件夹地址'],current.folders,path=>[path]);
      renderList('blacklist','黑名单列表',['文件名','文件夹地址'],current.blacklist,item=>[item.fileName,item.folder]);
      overlay.classList.remove('hidden');apply.focus();
    }catch(failure){error.textContent=failure.message;error.hidden=false;overlay.classList.remove('hidden');}
    finally{busy=false;entry.disabled=false;}
  };
  apply.onclick=async()=>{
    if(busy||!current)return;
    const selected=Object.fromEntries(['books','folders','blacklist'].map(key=>[key,[...columns.querySelectorAll(`input[data-key="${key}"]:not(:checked)`)].map(input=>input.value)]));
    selected.subscriptions=[...columns.querySelectorAll('[data-subscription]')].filter(input=>input.checked!==current.subscribed[input.dataset.subscription]).map(input=>({folder:input.dataset.subscription,subscribed:input.checked}));
    selected.revision=current.revision;
    const ids=new Set(selected.books),folders=new Set(selected.folders),removed=current.books.filter(item=>ids.has(item.id)||item.subscriptions.some(folder=>folders.has(folder)));
    const text='即将执行操作：将取下书籍：\n'+(removed.map(item=>item.fileName+'（'+item.folder+'）').join('\n')||'无')+'\n\n取下文件夹及其书籍：\n'+(selected.folders.join('\n')||'无')+'\n\n取消订阅（保留书籍）：\n'+(selected.subscriptions.filter(item=>!item.subscribed).map(item=>item.folder).join('\n')||'无')+'\n\n恢复订阅：\n'+(selected.subscriptions.filter(item=>item.subscribed).map(item=>item.folder).join('\n')||'无')+'\n\n取消黑名单：\n'+(selected.blacklist.join('\n')||'无');
    busy=true;apply.disabled=true;cancel.disabled=true;columns.inert=true;error.hidden=true;
    try{
      document.body.classList.add('file-list-confirming');
      if(!await confirm('确认应用',text,'确认'))return;
      if(!await confirm('再次确认','确认后将执行。','确认'))return;
      applyShelf(await api.applyLibraryLists(selected));overlay.classList.add('hidden');
      (entry.closest('details')?.querySelector('summary')||entry).focus();
    }catch(failure){error.textContent=failure.message;error.hidden=false;}
    finally{document.body.classList.remove('file-list-confirming');busy=false;apply.disabled=false;cancel.disabled=false;columns.inert=false;}
  };
}
