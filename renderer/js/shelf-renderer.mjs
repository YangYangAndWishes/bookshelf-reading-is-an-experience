// Layer rendering and DOM reuse. Mutable interaction state is supplied live.
export function createShelfRenderer(env){
const renderedLayers=new Map();
function fillShelfRow(row,layer,scale,extraScale=1,passive=false,snapshot){
  const list=env.booksByLayer(snapshot?.books||env.books).get(layer.id)||[];
  const positions=env.shelfPositions(snapshot).visual.books;
  for(const book of list){
    const position=positions.get(book.path||book.id);
    if(!position)continue;
    const spine=env.makeSpine(book,extraScale,passive,scale);
    spine.classList.add('shelf-positioned-spine');
    spine.style.left=`calc(50% + ${(position.start-env.SCENE_WIDTH/2)*scale}px)`;
    spine.style.width=`${(position.end-position.start)*scale}px`;
    row.append(spine);
  }
}
function renderShelf() {
    env.updateDisplayLayout();
    // 重渲染不能把书架的滚动位置清掉（问题3）：先记住，末尾再放回去。
    const keepScroll = env.els.bookshelf ? env.els.bookshelf.scrollTop : 0;
    // Render stored layers in logical units; display zoom never repacks their books.
    for(const object of env.els.shelves.querySelectorAll(':scope > .scene-cross-object'))object.remove();
    const visible=new Set(env.layers.map(layer=>layer.id));
    for(const [id,entry]of renderedLayers)if(!visible.has(id)){entry.node.remove();renderedLayers.delete(id);}
    const context=JSON.stringify([env.activeTheme,env.themePreferences,env.shelfStyle,env.shelfScene]);
    const index=env.booksByLayer(env.books),newPlates=[];
    let previousNode=null;
    const place=node=>{const expected=previousNode?previousNode.nextSibling:env.els.shelves.firstChild;if(node!==expected)env.els.shelves.insertBefore(node,expected);previousNode=node;};
    env.els.shelves.style.setProperty('--spine-gap', env.spineGapPx() + 'px');
    for (const layer of env.layers) {
      const list=index.get(layer.id)||[];
      const key=JSON.stringify([layer,list,list.map(b=>env.shelfPositions().visual.books.get(b.path||b.id)?.start)]);
      const existing=renderedLayers.get(layer.id);
      if(existing?.key===key&&existing.context===context&&existing.node.parentElement===env.els.shelves){place(existing.node);continue;}
      existing?.node.remove();
      const ls = env.effectiveLayerStyle(layer);
      const shelf = document.createElement('div');
      shelf.className = 'shelf';
      shelf.dataset.layerId = layer.id;

      // 铭牌：钉在搁板（灰色长条）上方的一层，必须始终显示文字（含默认名）。
      const plate = document.createElement('div');
      plate.className = 'shelf-plate';
      env.paintResource(plate, env.activeTheme.plaque);
      plate.style.color = env.activeTheme.plaque.textColor || '#3a3428';
      plate.textContent = String(layer.name || '').trim() || '书架';
      plate.title = '单击可修改本层名称（最多 6 个字）';
      env.applyPlatePosition(plate, ls.platePos);
      plate.addEventListener('click', (e) => {
        e.stopPropagation();
        env.renameLayer(layer);
      });
      shelf.appendChild(plate);

      const board = document.createElement('div');
      board.className = 'shelf-board';
      env.paintResource(board, env.activeTheme.shelf);
      const booksRow = document.createElement('div');
      booksRow.className = 'shelf-books';
      fillShelfRow(booksRow, layer, 1);
      shelf.appendChild(booksRow);
      shelf.appendChild(board);

      shelf.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        env.showCursorMenu(e.clientX, e.clientY, [
          { label: '书架样式', onClick: () => env.openShelfStyleSettings(layer.id) },
          { label: '添加装饰物', onClick: () => env.openDecorationPage(layer.id) },
          { label: '删除书架', onClick: () => env.deleteLayerConfirmed(layer) },
        ]);
      });
      // 左键空白：拖动=框选；单击=放大显示同标牌层
      shelf.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.spine') || e.target.closest('.shelf-plate')) return;
        env.startLayerGesture(e, layer);
      });
      place(shelf);renderedLayers.set(layer.id,{key,context,node:shelf});newPlates.push(plate);
    }

    // 所有书架下方的「增加一层书架」圆形按钮
    let addBtn = env.els.shelves.querySelector(':scope > #btn-add-layer');
    if(!addBtn){addBtn=document.createElement('button');
    addBtn.id = 'btn-add-layer';
    addBtn.className = 'shelf-add-layer';
    addBtn.textContent = '＋';
    addBtn.title = '增加一层书架';
    addBtn.addEventListener('click', () => env.addLayer());
    }place(addBtn);

    // 标牌长度增加一倍、文字仍居中（要求6）。
    for(const plate of newPlates)plate.style.width='auto';
    const widths=newPlates.map(plate=>plate.getBoundingClientRect().width/env.displayLayout.scale);
    newPlates.forEach((plate,i)=>{if(widths[i]>0)plate.style.width=Math.round(widths[i]*2)+'px';});

    env.drawShelfObjects(env.els.shelves, 1);
    env.updateShelfStage();
    if (env.els.bookshelf && keepScroll > 0) env.els.bookshelf.scrollTop = keepScroll;
    env.positionForegrounds();
    if (!env.els.layerZoomOverlay.classList.contains('hidden')) {
      const target = env.layers.find(layer => layer.id === env.layerZoomTargetId);
      if (target) {
        const scroll = env.els.layerZoomBody.scrollTop;
        env.openLayerZoom(target); env.els.layerZoomBody.scrollTop = scroll;
      } else env.els.layerZoomOverlay.classList.add('hidden');
    }
    env.organizer?.refresh();
  }
return {renderShelf,fillShelfRow};
}
