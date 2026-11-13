// Layer rendering and DOM reuse. Mutable interaction state is supplied live.
export function createShelfRenderer(env){
const renderedLayers=new Map();
function fillShelfRow(row, layer, scale, extraScale = 1, passive = false, snapshot) {
    const list = env.booksByLayer(snapshot?.books||env.books).get(layer.id)||[];
    const reserved = env.sceneReservations(snapshot?.layers||env.layers,snapshot?.scene.items||env.shelfScene.items).has(layer.id);
    if (!reserved) { for (const book of list) row.append(env.makeSpine(book, extraScale, passive)); return; }
    row.classList.add('scene-reserved-row');
    const lanes = new Map();
    for (const book of list) {
      const region = book.flowRegion;
      if (!region) continue; // The main process supplies the authoritative reservation layout.
      const key = `${region.start}:${region.end}`;
      let lane = lanes.get(key);
      if (!lane) {
        lane = document.createElement('div'); lane.className = 'scene-book-lane';
        lane.style.left = `calc(50% + ${(region.start - env.SCENE_WIDTH / 2) * scale}px)`;
        lane.style.width = `${(region.end - region.start) * scale}px`;
        lane.style.gap = `${env.SPINE_GAP_BASE * scale}px`;
        // Pack toward the occupied edge instead of leaving a centered moat around the object.
        lane.style.justifyContent = region.end < env.SCENE_WIDTH ? 'flex-end' : region.start > 0 ? 'flex-start' : env.ALIGN_CSS[env.effectiveLayerStyle(layer).align] || 'center';
        lanes.set(key, lane); row.append(lane);
      }
      const spine = env.makeSpine(book, extraScale, passive);
      spine.style.width = `${env.spineBaseWidth(book) * scale}px`;
      lane.append(spine);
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
      const key=JSON.stringify([layer,index.get(layer.id)||[]]);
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
      booksRow.style.justifyContent = env.ALIGN_CSS[ls.align] || 'center';
      fillShelfRow(booksRow, layer, 1);
      shelf.appendChild(booksRow);
      shelf.appendChild(board);

      // 右键：书架样式 / 删除书架
      shelf.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        e.stopPropagation();
        env.showCursorMenu(e.clientX, e.clientY, [
          { label: '书架样式', onClick: () => env.openShelfStyleSettings(layer.id) },
          { label: '删除书架', onClick: () => env.deleteLayerConfirmed(layer) },
        ]);
      });
      // 左键空白：拖动=框选；单击=放大显示同标牌层
      shelf.addEventListener('mousedown', (e) => {
        if (e.button !== 0) return;
        if (e.target.closest('.spine') || e.target.closest('.shelf-plate')) return;
        env.startLayerGesture(e, layer);
      });
      // 拖拽落点：拖到本层（含空层）的空白处 → 整组放到本层末尾（交互1/2）
      shelf.addEventListener('dragover', (e) => {
        if (!env.dragBookIds.length) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        shelf.classList.add('drop-target');
      });
      shelf.addEventListener('dragleave', (e) => {
        if (e.target === shelf) shelf.classList.remove('drop-target');
      });
      shelf.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        shelf.classList.remove('drop-target');
        if (!env.dragBookIds.length) return;
        const ids = env.dragBookIds.slice();
        env.dragBookIds = [];
        env.dropHandled = true;
        env.clearDropHints();
        env.moveBooksToLayerEnd(ids, layer.id);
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
