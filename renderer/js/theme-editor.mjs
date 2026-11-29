import {resizeCoreLayers,coreLayers} from './scene-model.mjs';
import {decorationFootprint,decorationDisplayBoxes} from './decoration-footprint.mjs';
import {placeholderBook} from './placeholder-spines.mjs';
import { mountArtworkControls, mountCoreLayers, mountBackgroundLayerSelect, mountRenderTitles } from './decoration-edit.mjs';
import { selectedBackgroundLayers, decorationBackgroundLayers, setDecorationBackgroundLayers, backgroundSpinePlan,sceneBackgroundWidths,sceneBackgroundHeight } from './decoration-background.mjs';
import { themeFont } from './theme-font.mjs';
import { readThemeImage } from './theme-upload.mjs';
import {THEME_RESOURCE_POLICY, themeImageCategory} from './theme-resource-limits.mjs';
import {SPINE_METRICS} from './spine-metrics.mjs';
import { decorationGeometry } from './scene-model.mjs';
import { themeObjectArt, fitCrossArtwork, updateArtwork, clipShelfArtwork, displayShelfFrame, defaultDecorationRows } from './scene-art.mjs';
import { SIMPLE_THEME, slotIds, fillDecorationSlots, resolveCrossSize } from './theme-model.mjs';
import { normalizeShelfView, shelfView, foregroundStage, foregroundRect, SHELF_CANVAS_WIDTH } from './shelf-view.mjs';
import { mountPlacedDecorations } from './placed-decorations.mjs';
import { foregroundRatio } from './foreground-editor.mjs';

const $ = id => document.getElementById(id);
const copy = value => structuredClone(value);
const toMiB = bytes => bytes / (1024 * 1024);
export function paintResource(el, resource = {}) {
  el.style.backgroundColor = resource.color || 'transparent';
  el.style.backgroundImage = resource.image ? `url("${resource.image}")` : 'none';
  el.style.backgroundSize = resource.fit === 'tile' ? 'auto' : resource.fit === 'stretch' ? '100% 100%' : resource.fit || 'cover';
  el.style.backgroundRepeat = resource.fit === 'tile' ? 'repeat' : 'no-repeat';
  el.style.backgroundPosition = 'center';
}

const previewPaints=new WeakMap();
function paintPreviewResource(el, resource={}) {
  const previous=previewPaints.get(el);
  if(previous && previous.image===resource.image && previous.color===resource.color && previous.fit===resource.fit)return;
  paintResource(el,resource);previewPaints.set(el,{image:resource.image,color:resource.color,fit:resource.fit});
}

export function mountThemeEditor(api, onChange, toast, shelf = {}) {
  let savedBaseline,savedForeground=new WeakMap();
  let decorationLayerId;
  let draftBaseline='',namesControl;
  let state, draft, section = 'spines', selected = 'B01', busy = false, deleteArmed = false;
  const overlay = document.createElement('div');
  overlay.id = 'theme-overlay'; overlay.className = 'overlay hidden';
  overlay.innerHTML = `<div class="overlay-backdrop"></div><section class="settings-panel theme-panel">
    <div class="theme-panel-header">
    <div class="theme-heading"><h2>主题</h2><button id="theme-close" class="btn">关闭</button></div>
    <div class="theme-toolbar"><select id="theme-list" aria-label="选择要编辑的主题"></select><div class="theme-button-group"><button id="theme-create" class="btn">新建</button><button id="theme-copy" class="btn">复制</button></div><div class="theme-button-group"><button id="theme-import" class="btn">导入</button><button id="theme-export" class="btn">导出</button></div><div class="theme-button-group"><button id="theme-delete" class="btn">删除</button></div></div>
    <section id="theme-package-help" class="theme-package-help" aria-labelledby="theme-package-help-title" hidden>
      <h3 id="theme-package-help-title">主题包需要准备哪些文件？</h3>
      <p>先准备下面的图片素材，再点击“新建”，按分类上传、保存并导出，即可得到可分享和导入的 ZIP 主题包。所有素材都可选，也可以直接在编辑器里设置纯色。</p>
      <div class="theme-package-table"><table>
        <thead><tr><th scope="col">素材</th><th scope="col">准备数量</th><th scope="col">说明</th></tr></thead>
        <tbody>
          <tr><th scope="row">书脊</th><td>0–36 张</td><td>对应 B01–B36，可为各样式绑定默认假书脊书名。建议准备窄、中、宽等不同宽高比，便于自动匹配。</td></tr>
          <tr><th scope="row">层板摆件</th><td>0–36 张</td><td>D01–D36 对应层板摆件。数量是需准备的独立图片数。只要 D 类有可用样式，空槽会循环复用同类样式；各槽可独立更换。D00 保持透明，可添加假书脊背景。</td></tr>
          <tr><th scope="row">书架</th><td>0–1 张</td><td>用于书架层板，适合横向纹理；未设置时使用简洁主题。</td></tr>
          <tr><th scope="row">背景</th><td>0–1 张</td><td>用于书架背后的背景；未设置时使用简洁主题，也可在编辑器中移除图片、设置底色。</td></tr>
          <tr><th scope="row">悬挂或垂落物</th><td>0–12 张</td><td>X01–X12 对应悬挂或垂落物。只要 X 类有可用样式，空槽会循环复用 X 类样式；各槽可独立更换。D、X 分别补齐，没有可用样式的类别保持为空。</td></tr>
          <tr><th scope="row">前景物体</th><td>按需准备</td><td>总数受主题包体积和配置预算约束。结构景片最多四片，上下左右各一整片；物体景片须为具体物体，不能包含真实书架、书脊或架上装饰物。支持透明图片、大小、透明度和单击动画；位置固定，不随滚动移动，可选窗口或书架零滚动参照。</td></tr>
          <tr><th scope="row">标牌</th><td>0–1 张</td><td>用于书架名称标牌；未设置时使用简洁主题。文字样式在编辑器中设置，也可导入 TTF、OTF 或 WOFF2 字体。</td></tr>
        </tbody>
      </table></div>
      <p><strong>图片要求：</strong>支持 PNG、JPEG、WebP、GIF，每张文件不超过 ${toMiB(THEME_RESOURCE_POLICY.maxImageBytes)} MiB，原图不超过 ${THEME_RESOURCE_POLICY.maxSourcePixels / 10000} 万像素，输出尺寸按分类限制；装饰物和前景支持 GIF 单击播放（最多 ${THEME_RESOURCE_POLICY.animation.maxFrames} 帧、${THEME_RESOURCE_POLICY.animation.maxDuration / 1000} 秒），其他分类使用首帧。透明素材推荐 PNG，书脊图片尽量裁去多余的透明边缘。应用只保存处理后的 PNG 或 PNG 动画帧及时间信息，不保留上传原图。</p>
      <details><summary>导出的 ZIP 内包含哪些文件？</summary>
        <ul><li><code>theme.json</code>：必需，由应用生成，包含主题名称、样式代号和资源配置。</li><li><code>64 位哈希文件名.png</code>：主题实际使用的图片，由应用自动命名；纯色样式无需图片文件。</li></ul>
        <p>导入的字体也会以哈希文件名存入主题包。这些文件都位于 ZIP 根目录，不要再套一层文件夹，也不要改动图片文件名或删除配置引用的图片。导入的 ZIP 不能超过 ${toMiB(THEME_RESOURCE_POLICY.archive.maxBytes)} MiB。</p>
        <p>请使用本应用的“导出”功能生成主题包；只把原始图片压缩成 ZIP 无法直接导入。为某一本书单独上传的书脊图片不属于主题包。</p>
      </details>
    </section>
    <label class="theme-name">主题名称 <input id="theme-name" maxlength="60" /></label>
    <p id="theme-notice" class="muted"></p>
    <section id="theme-recovery" hidden aria-label="主题恢复"><p id="theme-recovery-detail" role="status" style="white-space:pre-wrap;overflow-wrap:anywhere"></p><button id="theme-recover" class="btn">恢复最近有效版本</button></section>
    <nav id="theme-tabs" class="theme-tabs"></nav>
    </div>
    <div class="theme-workspace"><div class="theme-resource-editor"><div id="theme-grid" class="theme-grid"></div><div id="theme-fields"></div><section id="theme-placed-decorations" hidden></section></div>
      <aside><div id="theme-preview" class="theme-preview"></div><div id="theme-placement" class="theme-placement"></div><p id="theme-preview-hint" class="muted">预览当前主题效果。装饰物默认位置与大小用于新放入的物体。</p></aside></div>
    <div class="theme-panel-footer">
    <p id="theme-error" role="status"></p>
    <div class="settings-actions"><button id="theme-restore-resource" class="btn">恢复简洁资源</button><div class="theme-save-actions"><button id="theme-window-preview" title="预览当前草稿" class="btn">预览</button><button id="theme-use" title="保存当前草稿并应用于书架" class="btn">应用</button><button id="theme-save" title="仅保存编辑版" class="btn btn-primary">保存</button></div></div>
    </div>
    <input id="theme-upload" type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden />
  </section>`;
  document.body.append(overlay);
  const helpOverlay = document.createElement('div');
  helpOverlay.id = 'theme-package-help-overlay'; helpOverlay.className = 'overlay hidden';
  helpOverlay.innerHTML = `<div class="overlay-backdrop"></div><section class="settings-panel theme-panel" role="dialog" aria-modal="true" aria-labelledby="theme-package-dialog-title">
    <div class="theme-heading"><h2 id="theme-package-dialog-title">关于主题包</h2><button id="theme-package-help-close" class="btn">关闭</button></div>
  </section>`;
  const help = $('theme-package-help');
  help.hidden = false;
  helpOverlay.querySelector('.settings-panel').append(help);
  document.body.append(helpOverlay);
  const closePackageHelp = () => {
    helpOverlay.classList.add('hidden');
    $('btn-theme-package-help').closest('details').querySelector('summary').focus();
  };
  $('theme-package-help-close').onclick = closePackageHelp;
  helpOverlay.querySelector('.overlay-backdrop').onclick = closePackageHelp;
  helpOverlay.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Escape') closePackageHelp();
  });
  const openPackageHelp = () => {
    helpOverlay.classList.remove('hidden');
    helpOverlay.querySelector('.settings-panel').scrollTop = 0;
    $('theme-package-help-close').focus();
  };
  const categories = { spines: '书脊', decorations: '装饰物', shelf: '书架', background: '背景', foreground: '前景', plaque: '标牌', typography: '文字' };
  for (const [id, label] of Object.entries(categories)) {
    const button = document.createElement('button'); button.className = 'btn'; button.textContent = label; button.dataset.section = id;
    button.onclick = () => { section = id; selected = id === 'decorations' ? 'D01' : id === 'crossLayer' ? 'X01' : 'B01'; render(); }; $('theme-tabs').append(button);
  }
  let selection=0,selecting=false,canSwitch=false;
  const draftAreas=overlay.querySelectorAll('.theme-name,.theme-tabs,.theme-workspace,.theme-panel-footer,.theme-button-group,#theme-recovery');
  const showBusy=()=>overlay.classList.toggle('theme-busy',busy||selecting);
  const act = async action => {
    if (busy||selecting) return; busy = true; $('theme-error').textContent = ''; showBusy();
    try { await action(); } catch (error) { $('theme-error').textContent = error.message; } finally { busy = false; showBusy(); }
  };
  const publish = async next => { state = next || await api.themeState(); onChange(state); return state; };
  const placedList=mountPlacedDecorations($('theme-placed-decorations'),shelf.layers,()=>shelf.placed?.(draft?.damaged?undefined:draft),act);
  const refreshPlaced=()=>placedList.render(section==='decorations'&&!overlay.classList.contains('hidden'));
  const uniqueName = base => { let name = base, suffix = 2; while (state.list.some(t => t.name === name)) name = `${base} ${suffix++}`; return name; };
  const selectDraft = async (id,switchable=false) => {
    const request=++selection;
    selecting=true;canSwitch=switchable;showBusy();
    for(const area of draftAreas)area.inert=true;
    overlay.classList.toggle('theme-selecting',switchable);
    try{
      const result=await api.themeInspect(id);
      if(!result.problem&&section==='decorations')await resolveCrossSize(result.theme.crossLayer?.[selected]);
      if(request!==selection)return;
      namesControl=undefined;
      draft=copy(result.problem||result.theme);
      if(result.problem){const index=state.list.findIndex(t=>t.id===id);if(index>=0)state.list[index]=copy(result.problem);}
      if(!draft.damaged)fillDecorationSlots(draft);
      savedBaseline=copy(draft);
      savedForeground=new WeakMap((draft.foreground||[]).map((item,i)=>[item,copy(savedBaseline.foreground[i])]));
      deleteArmed=false;render();draftBaseline=JSON.stringify(draft);
    }catch(error){if(request===selection)throw error;}
    finally{
      if(request===selection){
        selecting=false;canSwitch=false;
        for(const area of draftAreas)area.inert=false;
        overlay.classList.remove('theme-selecting');showBusy();
      }
    }
  };
  const refreshList = (id=draft.id) => {
    $('theme-list').replaceChildren();
    for (const theme of state.list) { const option = new Option(theme.name+(theme.damaged?'（配置损坏）':''), theme.id); $('theme-list').add(option); }
    $('theme-list').value = id;
  };
  let artworkControls,previewState, previewFrame=0, gridDraft, gridSection;
  const sameArt = (a,b) => a && b && ['image','visual','imageWidth','imageHeight','fit','interaction','useBuiltinInteraction','animation','color'].every(k=>a[k]===b[k]);
  const schedulePreview = () => { if(!previewFrame) previewFrame=requestAnimationFrame(()=>{previewFrame=0;if(draft && !overlay.classList.contains('hidden'))preview();}); };
  function preview() {
    namesControl?.sync();
    refreshPlaced();
    overlay.querySelectorAll('.muted,#theme-notice,#theme-preview-hint').forEach(el=>el.hidden=true);
    if(previewFrame)cancelAnimationFrame(previewFrame);previewFrame=0;
    if(!draft||draft.damaged)return;
    const slot=$('theme-grid').querySelector(`[data-slot="${selected}"]`);
    if(slot && ['spines','decorations'].includes(section))paintPreviewResource(slot,section==='spines'?draft.spines[selected]:decorationResource());
    const mode=section==='decorations'?'decoration':section==='foreground'?'foreground':['shelf','background'].includes(section)?'composition':'sample';
    const composition=mode==='composition'||mode==='foreground';
    const host = $('theme-preview'); paintPreviewResource(host, composition?{color:'#f4f4f2'}:draft.background);
    $('theme-preview-hint').textContent=section==='foreground'?'虚线框表示书架位置与大小；景片按当前编辑的位置、大小和外观显示。':mode==='composition'?'组合预览：书架、背景和景片，使用当前窗口、缩放和主题设置。':'预览当前主题效果，不显示景片。装饰物默认位置与大小用于新放入的物体。';
    if(!previewState || previewState.mode!==mode || previewState.draft!==draft) {host.replaceChildren();previewState={mode,draft};}
    const cross=section==='decorations' && (decorationResource().span||1)>1;
    overlay.classList.toggle('theme-preview-cross',cross);
    overlay.classList.toggle('theme-preview-decoration',section==='decorations');
    overlay.classList.toggle('theme-preview-composition',composition);
    if(!composition)host.removeAttribute('title');
    if(section==='decorations') {previewCross(host,decorationResource());return;}
    if(composition) {previewComposition(host);return;}
    const p=previewState;
    if(!p.row) {
      p.row=document.createElement('div');p.row.className='theme-sample-row';p.spines=[];
      for(let i=0;i<6;i++) {
        const el=document.createElement('div');el.className='theme-sample-spine';el.textContent=i<4?['私人书房','分卷一','分卷二','阅读笔记'][i]:'';
        if(i===5){el.style.outline='1px dashed #999';el.title='D00 透明占位';}p.row.append(el);p.spines.push(el);
      }
      p.board=document.createElement('div');p.board.className='theme-sample-board';
      p.plaque=document.createElement('span');p.plaque.textContent='我的书架';p.board.append(p.plaque);host.append(p.row,p.board);
    }
    p.spines.forEach((el,i)=>{
      paintPreviewResource(el,i<4?draft.spines[section==='spines'&&i===0?selected:i===2?'B02':slotIds()[i]]:draft.decorations[i===4?'D01':'D00']);
      el.style.fontFamily=themeFont(draft);el.style.color=draft.typography.color==='auto'?'#333':draft.typography.color;
    });
    paintPreviewResource(p.board,draft.shelf);paintPreviewResource(p.plaque,draft.plaque);p.plaque.style.color=draft.plaque.textColor||'#3a3428';
  }
  function previewComposition(host) {
    const p=previewState,main=$('main'),viewport={width:main.clientWidth||innerWidth,height:main.clientHeight||innerHeight-66};
    const view=shelfView(viewport,draft.shelf,shelf.zoom?.()||1),options=normalizeShelfView(draft.shelf);
    const q=Math.min(host.clientWidth/viewport.width,host.clientHeight/viewport.height),scale=view.scale*q;
    if(!p.scene) {
      p.scene=document.createElement('div');p.scene.className='theme-composition-viewport';
      p.canvas=document.createElement('div');p.canvas.className='theme-composition-frame';p.scene.append(p.canvas);host.append(p.scene);p.rows=[];p.foreground=[];
    }
    paintPreviewResource(p.scene,draft.background);
    Object.assign(p.scene.style,{width:`${viewport.width*q}px`,height:`${viewport.height*q}px`,left:`${(host.clientWidth-viewport.width*q)/2}px`,top:`${(host.clientHeight-viewport.height*q)/2}px`});
    const gutter=$('bookshelf').clientLeft||0;
    const frame={left:(view.insets.left+gutter+Math.max(0,(view.width-2*gutter-SHELF_CANVAS_WIDTH*view.scale)/2))*q,top:view.insets.top*q,width:SHELF_CANVAS_WIDTH*scale,height:view.referenceHeight*scale};
    Object.assign(p.canvas.style,{left:`${frame.left}px`,top:`${frame.top}px`,width:`${frame.width}px`,height:`${frame.height}px`});
    const foregroundOnly=section==='foreground',rowCount=foregroundOnly?0:options.visibleRows;
    p.canvas.classList.toggle('theme-composition-outline',foregroundOnly);
    if(foregroundOnly&&!p.outlineLabel){p.outlineLabel=document.createElement('span');p.outlineLabel.textContent='书架区域';p.canvas.append(p.outlineLabel);p.canvas.setAttribute('aria-label','书架位置与大小示意');}
    while(p.rows.length>rowCount)p.rows.pop().row.remove();
    while(p.rows.length<rowCount) {
      const row=document.createElement('div'),board=document.createElement('div'),spines=[];
      row.className='theme-composition-row';board.className='theme-composition-board';row.append(board);
      for(let i=0;i<20;i++){const el=document.createElement('div');el.className='theme-composition-spine';row.append(el);spines.push(el);}
      p.canvas.append(row);p.rows.push({row,board,spines});
    }
    p.rows.forEach(({row,board,spines},r)=>{
      Object.assign(row.style,{top:`${451*r*scale}px`,width:`${frame.width}px`});
      paintPreviewResource(board,draft.shelf);Object.assign(board.style,{top:`${403*scale}px`,height:`${22*scale}px`});
      spines.forEach((el,i)=>{
        paintPreviewResource(el,draft.spines[slotIds()[(r*20+i)%36]]);
        Object.assign(el.style,{left:`${(51.5+67*i)*scale}px`,top:`${48*scale}px`,width:`${64*scale}px`,height:`${353*scale}px`});
      });
    });
    const visible=draft.foreground.filter(item=>!item.hidden);
    while(p.foreground.length>visible.length)p.foreground.pop().art.remove();
    visible.forEach((item,i)=>{
      let entry=p.foreground[i];
      if(!entry||!sameArt(entry.source,item)) {
        const art=themeObjectArt(item,620,280,{fixedPlacement:true});art.classList.add('theme-sample-foreground');if(entry)entry.art.replaceWith(art);else p.scene.append(art);
        entry=p.foreground[i]={art,source:{...item}};
      } else updateArtwork(entry.art,item.artwork);
      const stage=foregroundStage(item,{left:0,top:0,width:viewport.width*q,height:viewport.height*q},frame,scale,view.referenceHeight);
      const rect=foregroundRect(item,stage,foregroundRatio(item));
      Object.assign(entry.art.style,{left:`${rect.left}px`,top:`${rect.top}px`,width:`${rect.width}px`,height:`${rect.height}px`,opacity:String(item.opacity),transform:'none'});
    });
    host.title=`当前设置构图预览：内容区域 ${viewport.width} × ${viewport.height}；书架显示比例 ${view.scale.toFixed(3)}。${foregroundOnly?'虚线框表示书架位置与大小。':'示例书籍仅供构图参考。'}景片读取本主题当前编辑的位置、大小和外观。`;
  }
  function decorationSample(item,span,art) {
    const rows=shelf.decorationRows?.(decorationLayerId||shelf.layers?.()?.[0]?.id,span) || defaultDecorationRows(span);
    const view=art.viewBox.baseVal;
    let geometry;
    try {geometry=decorationGeometry({...item,span},rows.at(-1).boardTop-rows[0].boardTop,view.width/view.height);}
    catch {geometry={height:rows.at(-1).boardBottom,width:1408,anchorHeight:353};}
    return {rows,geometry};
  }
  // Draft assets can be newly imported and still exist only in this window.
  // Keep decoded alpha data for the selected style only.
  async function samplePixels(urls,current){
    const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
    for(const [i,url] of urls.entries()){
      const img=new Image();img.crossOrigin='anonymous';img.src=url;await img.decode();
      if(!current())return;
      if(i===0){canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;}
      // Theme animation frames have identical dimensions. Compositing them
      // retains their alpha union using one canvas regardless of frame count.
      ctx.drawImage(img,0,0);
    }
    const {width,height}=canvas;
    return {width,height,bitmap:ctx.getImageData(0,0,width,height).data};
  }
  function previewCross(host,item) {
    const p=previewState,span=item.span || (selected.startsWith('X')?2:1),width=Math.max(200,host.clientWidth-20);
    if(!p.scene) {
      p.scene=document.createElement('div');p.rows=[];
      p.object=document.createElement('div');p.object.className='theme-preview-object';p.scene.append(p.object);host.append(p.scene);
    }
    const scene=p.scene;scene.className=span>1?'theme-cross-preview':'theme-single-preview';scene.dataset.styleId=selected;
    if(!sameArt(p.source,item)) {
      p.art=themeObjectArt(item,620,280,{shelfViewport:true});p.source={...item};p.object.replaceChildren(p.art);
      const source=p.source;
      p.rasters=[];
      const builtin=item.useBuiltinInteraction??(!!item.interaction&&item.interaction!=='none');
      const urls=item.image?[item.image,...(builtin?[]:(item.animation?.frames||[]).map(f=>f.image))]:[];
      const current=()=>p.source===source&&previewState===p;
      if(urls.length)samplePixels([...new Set(urls)],current).then(raster=>{
        if(raster&&current()){p.rasters=[raster];schedulePreview();}
      }).catch(()=>{if(p.source===source&&previewState===p)toast('无法读取主题图片的可见边界');});
    } else updateArtwork(p.art,item.artwork);
    const art=p.art;fitCrossArtwork(art);
    const {rows,geometry}=decorationSample(item,span,art);
    const countInput=$('theme-background-count');
    if(countInput && document.activeElement!==countInput)countInput.value=item.backgroundCount??backgroundSpinePlan(geometry.width).count;
    const first=rows[0],last=rows.at(-1);
    const origin=(SPINE_METRICS.shelfWidth-(item.artwork?.frameWidth??geometry.width))*(item.defaultX??100)/100;
    const extent={},sample={...item,...geometry,x:origin,styleId:selected,span};
    const parts=decorationFootprint(sample,item,p.rasters,rows,extent);
    const display=decorationDisplayBoxes(sample,parts,extent,rows);
    const frame=display.frame;
    const zoom=Math.min(width/Math.max(600,geometry.width+40,frame.width+40),150/419);
    const height=geometry.height*zoom,w=geometry.width*zoom;
    const boardBottom=last.boardBottom*zoom;
    scene.style.height=`${boardBottom}px`;
    while(p.rows.length>span)p.rows.pop().remove();
    while(p.rows.length<span) {
      const row=document.createElement('div');row.className='theme-preview-row';row.append(`第 ${p.rows.length+1} 层`);
      const board=document.createElement('div');board.className='theme-preview-board';paintPreviewResource(board,draft.shelf);row.append(board);scene.insertBefore(row,p.object);p.rows.push(row);
    }
    p.rows.forEach((row,i)=>{
      const {top,boardTop,boardBottom}=rows[i];
      row.style.top=`${top*zoom}px`;
      row.style.height=`${(boardBottom-top)*zoom}px`;
      row.querySelector('.theme-preview-board').style.height=`${(boardBottom-boardTop)*zoom}px`;
    });
    const left=(width-frame.width*zoom)*(item.defaultX??100)/100-frame.left*zoom,top=(first.boardTop-geometry.anchorHeight)*zoom;
    p.backgrounds ||= new Map();const backgroundLayers=decorationBackgroundLayers(item,span);
    for(const [layer,entry]of p.backgrounds)if(!backgroundLayers.includes(layer)){entry.el.remove();p.backgrounds.delete(layer);}
    for(const background of backgroundLayers) {
      let entry=p.backgrounds.get(background);
      if(!entry){const el=document.createElement('div');el.className='theme-preview-background';el.dataset.backgroundLayer=background;scene.insertBefore(el,p.object);entry={el};p.backgrounds.set(background,entry);}
      const backdrop=entry.el;backdrop.style.cssText=`top:${rows[background-1].boardTop*zoom}px;left:${left}px;width:${w}px;`;
      const titles=slotIds().map(id=>draft.spines[id]?.placeholderTitle||'').concat(item.backgroundTitles||[]);
      const widths=sceneBackgroundWidths(sample,item,background),count=widths.length;
      const key=JSON.stringify([draft.id,selected,count,titles,item.renderTitles,item.backgroundSpines]);
      Object.assign(backdrop.style,{left:`${left+zoom}px`,width:`${w-2*zoom}px`,gap:`${SPINE_METRICS.gap*zoom}px`});
      const relativeLeft=(frame.left-1)*zoom;
      backdrop.style.clipPath=`inset(-${(rows[background-1].boardTop-rows[background-1].top)*zoom}px ${w-2*zoom-relativeLeft-frame.width*zoom}px 0 ${relativeLeft}px)`;
      if(entry.key!==key) {
        backdrop.replaceChildren();entry.key=key;
        for(let i=0;i<count;i++) {
          const spine=document.createElement('div');spine.className='decorative-spine';
          shelf.paintSpine?.(spine,placeholderBook(draft,{...item,placeholderSeed:`${draft.id}/${selected}`},i,background),353*zoom,draft);backdrop.append(spine);
        }
      }
      Array.from(backdrop.children).forEach((spine,i)=>{
        spine.style.width=`${widths[i]*zoom}px`;spine.style.height=`${sceneBackgroundHeight(item,background,i)*zoom}px`;
      });
    }
    p.object.style.cssText=`left:${left}px;top:${top}px;width:${w}px;height:${height}px;`;
    displayShelfFrame(p.object,frame,geometry.width,top/zoom-first.top,zoom,true);
    for(const hit of p.object.querySelectorAll('.scene-object-hit'))hit.remove();
    for(const n of item.noOccupation?[]:coreLayers(item,span)){
      const row=rows[n-1],hit=document.createElement('div');hit.className='scene-object-hit';
      hit.style.cssText=`left:${frame.left*zoom}px;top:${row.top*zoom-top}px;width:${frame.width*zoom}px;height:${(row.boardBottom-row.top)*zoom}px`;p.object.append(hit);
    }
    clipShelfArtwork(p.object,top,height,first.top*zoom,boardBottom);
    const boards=rows.map((row,i)=>({element:p.rows[i].querySelector('.theme-preview-board').cloneNode(false),
      top:row.boardTop-first.top,left:0,width:geometry.width,height:row.boardBottom-row.boardTop}));
    if(artworkControls)for(const [layer,{el}] of p.backgrounds){
      const clone=el.cloneNode(true);clone.style.clipPath=`inset(-${rows[layer-1].boardTop-rows[layer-1].top}px 0 0)`;
      clone.style.gap=SPINE_METRICS.gap+'px';
      Array.from(clone.children).forEach(child=>{
        child.style.width=parseFloat(child.style.width)/zoom+'px';child.style.height=parseFloat(child.style.height)/zoom+'px';
      });
      boards.push({element:clone,left:1,top:rows[layer-1].boardTop-first.top,width:geometry.width-2,height:0});
    }
    artworkControls?.setRegion({coreBands:(item.noOccupation?[]:coreLayers(item,span)).map(n=>({top:rows[n-1].top-first.top,height:rows[n-1].boardBottom-rows[n-1].top})),maxWidth:1408-origin,width:geometry.width,height:last.boardBottom-first.top,artTop:top/zoom-first.top,
      artHeight:geometry.height,display,boards});
    art.setAttribute('preserveAspectRatio','xMidYMid meet');
  }
  let uploadAction;
  function upload(multiple, action) { uploadAction = action; $('theme-upload').multiple = multiple; $('theme-upload').value = ''; $('theme-upload').click(); }
  $('theme-upload').onchange = () => act(async () => {
    const files = [...$('theme-upload').files]; if (!files.length) return;
    if (files.length > 36) throw new Error('一次最多选择 36 张图片');
    const category=section==='decorations'?themeImageCategory(selected.startsWith('X')?'crossLayer':'decorations',decorationResource()):section;
    const images=[];
    for(const file of files)images.push(await readThemeImage(file,['decorations','foreground'].includes(section),category));
    await uploadAction(images); render();
  });
  function button(label, action, parent = $('theme-fields')) {
    const el = document.createElement('button'); el.className = 'btn'; el.textContent = label; el.disabled = draft.builtin; el.onclick = action; parent.append(el); return el;
  }
  function field(label, type, value, change, parent = $('theme-fields')) {
    const wrapper = document.createElement('label'); wrapper.className = 'theme-field'; wrapper.append(document.createTextNode(label));
    const input = document.createElement('input'); input.type = type; input.value = value; input.disabled = draft.builtin;
    input.oninput = () => { change(type === 'number' || type === 'range' ? Number(input.value) : input.value); schedulePreview(); };
    wrapper.append(input); parent.append(wrapper); return input;
  }
  function editResource(resource, replace, saved) {
    field('颜色', 'color', /^#/.test(resource.color) ? resource.color : '#ffffff', color => { resource.color = color; resource.enabled=true; delete resource.visual; replace(resource); });

    const label = document.createElement('label'); label.className = 'theme-field'; label.textContent = '图片适配 ';
    const fit = document.createElement('select'); for (const [value, title] of [['stretch', '拉伸'], ['contain', '完整显示'], ['cover', '裁剪填充'], ['tile', '平铺']]) fit.add(new Option(title, value));
    fit.value = resource.fit || (section === 'decorations' ? 'contain' : section === 'spines' ? 'stretch' : 'cover'); fit.disabled = draft.builtin;
    fit.onchange = () => { resource.fit = fit.value; replace(resource); preview(); }; label.append(fit); $('theme-fields').append(label);
    const actions=document.createElement('div');actions.className='theme-resource-actions';$('theme-fields').append(actions);
    button('导入...', () => upload(false, images => replace({ ...resource, enabled:true,color: 'transparent', ...images[0], animation: images[0].animation, asset: undefined, visual: undefined })),actions);
    button('移除', () => { replace({ ...resource, image: undefined, asset: undefined, animation: undefined }); render(); },actions);
    button('恢复默认', () => { namesControl=undefined;replace(copy(saved)); render(); },actions);
  }
  function check(label, value, action, parent = $('theme-fields')) {
    const wrapper=document.createElement('label'); wrapper.className='theme-field';
    const input=document.createElement('input'); input.type='checkbox'; input.checked=value; input.disabled=draft.builtin;
    input.onchange=()=>action(input.checked); wrapper.append(input,label); parent.append(wrapper); return input;
  }
  function choices(label, options, value, action, parent = $('theme-fields')) {
    const wrapper=document.createElement('label'); wrapper.className='theme-field'; wrapper.append(label);
    const select=document.createElement('select'); select.setAttribute('aria-label',label);
    for(const [value,title] of options) select.add(new Option(title,value));
    select.value=String(value); select.disabled=draft.builtin; select.onchange=()=>action(select.value);
    wrapper.append(select); parent.append(wrapper); return select;
  }
  function objectOptions(item, parent = $('theme-fields'), foreground = false) {
    const builtin=item.useBuiltinInteraction ?? (!!item.interaction && item.interaction!=='none');
    check('使用内置互动',builtin,value=>{item.useBuiltinInteraction=value; if(value && (!item.interaction || item.interaction==='none'))item.interaction='natural'; render();},parent);
    const interaction=choices('单击互动',[['natural','图片摇摆'],['sway','整体摇摆'],['bounce','轻跳'],...(foreground?[['fade-out','点击淡出']]:[])],item.interaction || 'natural',value=>{item.interaction=value;preview();},parent);
    interaction.disabled=draft.builtin || !builtin;
    const hint=document.createElement('p'); hint.className='muted'; hint.textContent='未勾选时：GIF 静止显示首帧，单击播放一次后复位；普通图片保持静止。'; parent.append(hint);
    if(foreground){const fadeHint=document.createElement('p');fadeHint.className='muted';fadeHint.textContent='点击以淡出。再次点击顶部“还原”恢复。';parent.append(fadeHint);}
  }
  function decorationResource() { return selected.startsWith('X') ? draft.crossLayer[selected] : draft.decorations[selected]; }
  async function saveDraft() {
    namesControl?.commit();
    const theme = await api.themeSave(draft,false);
    state=await api.themeState(); await selectDraft(theme.id);
    return theme;
  }
  async function useSavedTheme() {
    namesControl?.commit();
    // Refresh the scene before measuring; the host validates it again in one transaction.
    await shelf.refresh?.();
    const next=await api.themeApply(draft);
    await shelf.refresh?.();await publish(next);await selectDraft(draft.id);
  }
  function globalSpinePreferences() {
    for(const [id,label,key] of [['show-spine-images','显示自定义书脊','showImages'],['match-spine-width','自动匹配','matchSpineWidth']]) {
      const input=check(label,!!state.preferences[key],value=>act(async()=>{await publish(await api.themePreferences({[key]:value}));render();}));
      input.id=id;input.disabled=false;input.setAttribute('aria-label',label);
    }
  }
  function globalShelfPlacement() {
    const current=shelf.settings?.()||{},positions=['居左','偏左','左中','居中','右中','偏右','居右'];
    const position=field('标牌位置','range',current.platePos||0,()=>{});position.id='theme-plate-position';position.min=0;position.max=6;position.step=1;position.disabled=false;position.setAttribute('aria-label','标牌位置');
    const value=document.createElement('span');value.textContent=positions[Number(position.value)];position.parentElement.append(value);
    position.oninput=()=>{value.textContent=positions[Number(position.value)];};
    position.onchange=()=>act(async()=>{await shelf.setPlacement({platePos:Number(position.value)});preview();});
    const alignment=choices('书脊对齐',[['left','向左对齐'],['center','居中'],['right','向右对齐']],current.align||'center',align=>act(async()=>{await shelf.setPlacement({align});preview();}));
    alignment.id='theme-spine-align';alignment.disabled=false;alignment.setAttribute('aria-label','书脊对齐');
  }
  function decorationOptions(item) {
    if(selected!=='D00') objectOptions(item);
    const span=Number(item.span) || (selected.startsWith('X') ? 2 : 1);
    const resizeSpan=value=>{const before=item.span||span,current=selectedBackgroundLayers(item,before);item.coreLayers=resizeCoreLayers(item.coreLayers,before,value);item.span=value;setDecorationBackgroundLayers(item,current.length===before?Array.from({length:value},(_,i)=>i+1):current.filter(n=>n<=value),value);};
    const crossEnabled=span>1;
    if(selected!=='D00') check('是否跨层展示',crossEnabled,value=>{item.crossLayerEnabled=true;resizeSpan(value?Math.max(2,span):1);render();});
    if(crossEnabled) {
      const input=field('跨层层数（2–4）','number',span,value=>{
        const count=Math.max(2,Math.min(4,Math.round(value)||2));resizeSpan(count);input.value=count; renderCore();renderBackground();
      }); input.min=2; input.max=4; input.setAttribute('aria-label','跨层层数');
    }
    const corePanel=document.createElement('div');$('theme-fields').append(corePanel);
    const renderCore=()=>mountCoreLayers(corePanel,item,item.span||span,(selection,off)=>{
      item.coreLayers=selection;item.noOccupation=off;renderCore();renderBackground();schedulePreview();
    },draft.builtin);
    renderCore();
    const geometryWidth=()=>{
      const art=previewState?.scene?.dataset.styleId===selected?previewState.art:themeObjectArt(item);
      updateArtwork(art,item.artwork);fitCrossArtwork(art);
      return decorationSample(item,item.span||span,art).geometry.width;
    };
    const background=document.createElement('div');background.className='theme-background-controls'; $('theme-fields').append(background);
    function renderBackground() {
      background.replaceChildren(); const count=item.span||span;
      mountBackgroundLayerSelect(background,item,count,value=>{setDecorationBackgroundLayers(item,value,count);preview();},draft.builtin,'绘制书脊于');
      const label=document.createElement('label');label.className='theme-field';label.append('绘制数目');
      const input=document.createElement('input');input.type='number';input.min='1';input.step='1';input.id='theme-background-count';input.setAttribute('aria-label','绘制数目');input.disabled=draft.builtin;
      const currentCount=()=>item.backgroundCount??backgroundSpinePlan(geometryWidth()).count;
      input.value=currentCount();
      const update=final=>{
        if(input.value===''&&!final)return;
        const plan=backgroundSpinePlan(geometryWidth(),Number(input.value));
        if(plan.error){toast(`超过绘制宽度${plan.error}，请重新输入。`);if(final)input.value=currentCount();return;}
        item.backgroundCount=plan.count;preview();
      };
      input.oninput=()=>update(false);input.onchange=()=>update(true);label.append(input);background.append(label);
    }
    renderBackground();
    namesControl=mountRenderTitles($('theme-fields'),draft,()=>({resource:{...item,placeholderSeed:`${draft.id}/${selected}`},width:geometryWidth(),span:item.span||span}),value=>{item.backgroundSpines=value;schedulePreview();},toast,draft.builtin);
    const size=field('默认物体大小 %','number',(item.defaultSize||1)*100,value=>{item.defaultSize=Math.max(.1,Math.min(2,value/100));});size.min=10;size.max=200;
    const position=field('默认书架位置 %','number',item.defaultX ?? 100,value=>{item.defaultX=Math.max(0,Math.min(100,value));});position.min=0;position.max=100;
    {
      const editor=document.createElement('details');editor.style.width='100%';const summary=document.createElement('summary');summary.textContent='编辑图片与显示框';editor.append(summary);
      const controls=document.createElement('div');editor.append(controls);$('theme-fields').append(editor);
      artworkControls=mountArtworkControls(controls,item,item.artwork,value=>{item.artwork=value;schedulePreview();},draft.builtin,toast);
    }
    const target=document.createElement('select'); target.setAttribute('aria-label','跨层装饰物起始层');
    (shelf.layers?.()||[]).forEach((layer,i)=>target.add(new Option(`第 ${i+1} 层 · ${layer.name || '书架'}`,layer.id))); $('theme-placement').append(target);
    if([...target.options].some(option=>option.value===decorationLayerId))target.value=decorationLayerId;
    decorationLayerId=target.value;
    target.onchange=()=>{decorationLayerId=target.value;preview();};
    const place=button('保存并放置到此层',()=>act(async()=>{
      const styleId=selected,layerId=target.value;
      if(!draft.builtin) await saveDraft();
      await useSavedTheme();
      await shelf.place(styleId,layerId); closeAfterPlacement();
    }),$('theme-placement')); place.disabled=!target.options.length;
  }
  function closeAfterPlacement() { overlay.classList.add('hidden'); toast('已放置，可直接拖动；单击播放互动'); }
  function render() {
    namesControl?.commit();namesControl=undefined;artworkControls=undefined;
    const damaged=!!draft.damaged;
    $('theme-recovery').hidden=!damaged;
    overlay.querySelector('.theme-workspace').style.display=damaged?'none':'';
    $('theme-tabs').style.display=damaged?'none':'';
    for(const id of ['theme-copy','theme-export','theme-use','theme-window-preview'])$(id).disabled=damaged;
    refreshList(); $('theme-name').value = draft.name; $('theme-name').disabled = draft.builtin;
    $('theme-delete').disabled = draft.builtin; $('theme-delete').textContent = deleteArmed ? '确认永久删除' : '删除'; $('theme-save').disabled = draft.builtin;
    if(damaged){
      $('theme-name').disabled=true;$('theme-save').disabled=true;$('theme-restore-resource').hidden=true;
      $('theme-notice').textContent=state.requestedActiveId===draft.id?'当前主题无法读取，暂用简洁主题显示。原主题选择已保留。':'此主题暂时无法读取，其他主题仍可正常使用。';
      $('theme-recovery-detail').textContent=`文件位置：${draft.configPath||draft.id}\n${draft.error||'主题配置无法读取'}\n${draft.recoverable?'恢复将保留损坏原件，并还原最近有效配置。':'没有可用的完整备份。可保留文件进行修复，或删除此主题；删除前会另存现有损坏配置。'}`;
      $('theme-recover').disabled=!draft.recoverable;
      return;
    }
    $('theme-notice').textContent = draft.builtin ? '简洁主题为内置资源。请新建或复制主题后编辑。' : '预览显示当前草稿；保存只更新编辑版；应用会保存当前草稿并在书架生效。';
    $('theme-tabs').querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.section === section));
    $('theme-fields').replaceChildren(); $('theme-placement').replaceChildren();
    refreshPlaced();
    $('theme-restore-resource').disabled=draft.builtin;
    $('theme-restore-resource').hidden=!draft.builtin;
    if (section === 'spines' || section === 'decorations') {
      if(section==='spines')globalSpinePreferences();
      const resources=section==='decorations'?{...draft.decorations,...draft.crossLayer}:draft.spines;
      if(gridDraft!==draft || gridSection!==section) {
      $('theme-grid').replaceChildren();gridDraft=draft;gridSection=section;
      for (const [id, resource] of Object.entries(resources)) {
        const el = document.createElement('button'); el.className = `theme-slot ${id === selected ? 'active' : ''}`; el.textContent = id; el.title = id === 'D00' ? '永久透明占位，不参与重复分配' : id; paintResource(el, resource);
        el.dataset.slot=id;el.onclick = () => {
          const pick=resources[id];
          if(!pick.crossSizePending){selected=id;render();return;}
          act(async()=>{
            await resolveCrossSize(pick);
            const saved=savedBaseline.crossLayer[id];
            if(saved.image===pick.image){saved.imageWidth=pick.imageWidth;saved.imageHeight=pick.imageHeight;delete saved.crossSizePending;draftBaseline=JSON.stringify(savedBaseline);}
            selected=id;render();
          });
        }; $('theme-grid').append(el);
      }
      }
      for(const el of $('theme-grid').children)el.classList.toggle('active',el.dataset.slot===selected);
      const current=[...$('theme-grid').children].find(el=>el.dataset.slot===selected);if(current)paintResource(current,resources[selected]);
      if (selected !== 'D00') {
        const category=selected.startsWith('X')?'crossLayer':section;
        editResource(draft[category][selected], value => { draft[category][selected] = value; }, savedBaseline[category][selected]);
      }
      if(section==='spines')field('默认书名','text',resources[selected].placeholderTitle||'',value=>{if(value.trim())resources[selected].placeholderTitle=value.trim().slice(0,80);else delete resources[selected].placeholderTitle;preview();});
      if(section==='decorations'&&resources[selected].enabled!==false) decorationOptions(decorationResource());
    } else if (section === 'foreground') {
      $('theme-grid').replaceChildren();gridSection=undefined;
      const visibility=document.createElement('label'); visibility.className='theme-field';
      const show=document.createElement('input'); show.id='theme-foreground-visible'; show.type='checkbox'; show.checked=state.preferences.showForeground;
      show.onchange=()=>act(async()=>{await publish(await api.themePreferences({showForeground:show.checked})); render();});
      visibility.append(show,'显示书架当前主题的前景（立即生效）'); $('theme-fields').append(visibility);
      const hint=document.createElement('p'); hint.className='muted'; hint.textContent=draft.builtin ? '简洁主题不包含装饰物或景片。添加图片前，请新建或复制主题。' : '前景属于当前主题草稿，应用后在书架生效。'; $('theme-fields').append(hint);
      if(draft.builtin) {
        const edit=button('复制主题并编辑前景',()=>act(async()=>{const theme=await api.themeSave({...draft,name:uniqueName('我的书房')},true);await publish(await api.themePreferences({activeId:theme.id,showForeground:true}));await selectDraft(theme.id);})); edit.disabled=false;
      }
      draft.foreground.forEach((item, index) => {
        const row = document.createElement('div'); row.className = 'theme-foreground-row'; $('theme-fields').append(row);
        const art = themeObjectArt(item,620,280,{fixedPlacement:true}); art.style.cssText='width:90px;height:125px'; row.append(art);
        const controls=document.createElement('div');controls.className='theme-foreground-settings';row.append(controls);
        objectOptions(item, controls, true);
        choices('定位参照',[['viewport','窗口（固定）'],['shelf','书架零滚动位置（固定）']],item.anchor||'viewport',value=>{item.anchor=value;render();},controls);
        const metrics=document.createElement('div');metrics.className='theme-foreground-metrics';controls.append(metrics);
        for (const [key, label, limit] of [['x', '水平 %', 100], ['y', '垂直 %', 100], ['width', '宽度 %', 100], ['opacity', '不透明度', 1]]) { const attached=item.anchor==='shelf' && ['x','y'].includes(key),min=attached?-100:key==='width'?2:0,max=attached?200:limit; const input = field(label, 'number', item[key], value => { item[key] = Math.max(min, Math.min(max, value)); }, metrics); input.min=String(min);input.max=String(max); input.step = key === 'opacity' ? '0.05' : '1'; }
        const actions=document.createElement('div');actions.className='theme-foreground-item-actions';controls.append(actions);
        button('导入...', () => upload(false, images => { Object.assign(item, {...images[0],animation:images[0].animation,asset:undefined,visual:undefined}); }), actions);
        check('显示此景片',!item.hidden,value=>{item.hidden=!value;preview();},actions);
        button('移除', () => { draft.foreground.splice(index, 1); render(); }, actions);
        const restore=button('恢复默认',()=>{const saved=savedForeground.get(item);if(!saved)return;for(const key of Object.keys(item))delete item[key];Object.assign(item,copy(saved));render();},actions);
        restore.disabled=draft.builtin||!savedForeground.has(item);
      });
      const actions=document.createElement('div');actions.className='theme-foreground-actions';$('theme-fields').append(actions);
      button('导入...', () => upload(true, images => { draft.foreground.push(...images.map(image => ({ ...image, interaction:'natural', useBuiltinInteraction:false, anchor:'viewport', x:100, y:100, width:20, opacity:1 }))); }),actions);
      button('清空前景', () => { draft.foreground = []; render(); },actions);
      button('恢复默认',()=>{draft.foreground=copy(savedBaseline.foreground);savedForeground=new WeakMap(draft.foreground.map((item,i)=>[item,copy(savedBaseline.foreground[i])]));render();},actions);
    } else if (section === 'typography') {
      const name=document.createElement('p');name.textContent=draft.typography.fontName||'使用系统字体';$('theme-fields').append(name);
      const actions=document.createElement('div');actions.className='theme-font-actions';$('theme-fields').append(actions);
      button('导入字体（TTF / OTF / WOFF2）',()=>{
        const input=document.createElement('input');input.type='file';input.accept='.ttf,.otf,.woff2';
        input.onchange=()=>act(async()=>{
          const file=input.files[0];if(!file)return;if(file.size>20*1024*1024)throw new Error('字体不能超过 20 MB');
          const ext=file.name.split('.').at(-1).toLowerCase();if(!['ttf','otf','woff2'].includes(ext))throw new Error('不支持的字体格式');
          const data=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(file);});
          const fontData=`data:font/${ext};base64,${data.split(',')[1]}`;
          await new FontFace('ThemeFontValidation',`url("${fontData}")`).load();
          draft.typography.fontData=fontData;draft.typography.fontName=file.name;delete draft.typography.fontAsset;render();
        });input.click();
      },actions);
      button('使用系统字体',()=>{delete draft.typography.fontData;delete draft.typography.fontAsset;delete draft.typography.fontName;render();},actions);
      const select = document.createElement('select'); for (const [value, label] of [['sans-serif', '无衬线'], ['serif', '衬线'], ['monospace', '等宽']]) select.add(new Option(label, value));
      select.value = draft.typography.family; select.disabled = draft.builtin; select.onchange = () => { draft.typography.family = select.value; preview(); }; $('theme-fields').append(select);
      field('书脊文字颜色', 'color', draft.typography.color === 'auto' ? '#333333' : draft.typography.color, color => { draft.typography.color = color; });
      button('自动对比度', () => { draft.typography.color = 'auto'; preview(); });
    } else {
      editResource(draft[section], value => { draft[section] = value; }, savedBaseline[section]);
      if(section==='shelf') {
        globalShelfPlacement();
        const options=normalizeShelfView(draft.shelf);draft.shelf.safeInsets={...options.safeInsets};
        const input=field('书架整体缩放 %','number',Math.round(options.widthScale*100),value=>{if(Number.isFinite(value)&&value>=30&&value<=200)setScale(value,false);});input.id='theme-shelf-scale-number';input.min=30;input.max=200;input.disabled=false;
        const scaleControls=document.createElement('span');scaleControls.className='theme-scale-controls';input.parentElement.classList.add('theme-scale-setting');input.parentElement.append(scaleControls);scaleControls.append(input);
        const slider=document.createElement('input');slider.type='range';slider.id='theme-shelf-scale-slider';slider.min=30;slider.max=200;slider.step=1;slider.value=input.value;slider.setAttribute('aria-label','书架整体缩放 %');scaleControls.append(slider);
        function setScale(value,updateInput=true){const percent=Math.max(30,Math.min(200,Math.round(value)||100));draft.shelf.widthScale=percent/100;if(updateInput)input.value=String(percent);slider.value=String(percent);schedulePreview();}
        slider.oninput=()=>setScale(Number(slider.value));
        const commitBuiltin=()=>{if(draft.builtin)act(async()=>{await publish(await api.themeShelfView({widthScale:draft.shelf.widthScale},draft.id));});};
        input.onchange=()=>{setScale(Number(input.value));commitBuiltin();};slider.onchange=commitBuiltin;
        const show=check('显示到主界面',!!state.preferences.showShelfScale,value=>act(async()=>{await publish(await api.themePreferences({showShelfScale:value}));}));show.id='theme-show-shelf-scale';show.disabled=false;
        const visible=field('适配可见层数','number',options.visibleRows,value=>{draft.shelf.visibleRows=Math.max(1,Math.min(4,Math.round(value)||2));});visible.min=1;visible.max=4;
        for(const [side,label] of [['top','上方留白 %'],['bottom','下方留白 %'],['left','左侧留白 %'],['right','右侧留白 %']]) {
          const inset=field(label,'number',options.safeInsets[side],value=>{draft.shelf.safeInsets[side]=Math.max(0,Math.min(35,value||0));});inset.min=0;inset.max=35;
        }
        const jump=check('开启跳转',draft.shelf.jumpScroll===true,value=>{draft.shelf.jumpScroll=value;if(draft.builtin)act(async()=>{await publish(await api.themeShelfView({jumpScroll:value},draft.id));});});jump.disabled=false;jump.setAttribute('aria-label','开启跳转');
        const hint=document.createElement('p');hint.className='muted';hint.textContent='保存后，滚轮向下跳到下一层，向上返回上一层；关闭后恢复连续滚动。';$('theme-fields').append(hint);
      }
      if (section === 'background') button('无背景', () => { draft.background = { color: 'transparent' }; render(); });
      if (section === 'plaque') field('标牌文字颜色', 'color', draft.plaque.textColor || '#3a3428', color => { draft.plaque.textColor = color; });
    }
    if(!['spines','decorations'].includes(section)){$('theme-grid').replaceChildren();gridSection=undefined;}
    preview();
  }
  $('theme-restore-resource').onclick=()=>{
    if(section==='decorations') {
      const category=selected.startsWith('X')?'crossLayer':'decorations';
      draft[category][selected]=copy(savedBaseline[category][selected]);
    } else if(section==='spines')draft.spines[selected]=copy(SIMPLE_THEME.spines[selected]);
    else draft[section]=copy(SIMPLE_THEME[section]);
    render();
  };
  $('theme-name').oninput = () => { draft.name = $('theme-name').value; };
  $('theme-list').onchange = () => {
    if(busy&&!canSwitch)return;
    $('theme-error').textContent='';
    return selectDraft($('theme-list').value,true).catch(error=>{$('theme-error').textContent=error.message;});
  };
  $('theme-recover').onclick = () => act(async()=>{
    const id=draft.id,next=await api.themeRestore(id);
    if(next.preferences.activeId===id)await shelf.refresh?.();
    await publish(next);await selectDraft(id);
    if(draft.damaged||next.list.find(theme=>theme.id===id)?.damaged)throw new Error('主题仍无法读取，请检查恢复文件');
    const paths=next.preservedPaths||[next.preservedPath].filter(Boolean);
    toast(paths.length?`主题已恢复，原件保存在 ${paths.join('、')}`:'主题已恢复');
  });
  $('theme-create').onclick = () => act(async () => { const theme = await api.themeSave({ ...copy(SIMPLE_THEME), name: uniqueName('自定义主题') }, true); await publish(); await selectDraft(theme.id); });
  $('theme-copy').onclick = () => act(async () => { const theme = await api.themeSave({ ...draft, name: uniqueName(`${draft.name} 副本`) }, true); await publish(); await selectDraft(theme.id); });
  $('theme-save').onclick = () => act(async () => { await saveDraft(); toast('主题已保存'); });
  $('theme-use').onclick = () => act(async () => { await useSavedTheme(); toast('已使用主题'); });
  $('theme-window-preview').onclick = () => act(async () => {
    namesControl?.commit();
    await api.openThemePreview({theme:copy(draft),zoom:shelf.zoom?.()});
  });
  $('theme-delete').onclick = () => {
    if (!deleteArmed) {
      deleteArmed=true;
      $('theme-delete').textContent='确认永久删除';
      $('theme-error').textContent=draft.damaged?'将移除主题和其图片；现有损坏配置会另存保留。文件书脊图片不受影响。':'将删除此主题的配置和全部主题图片，无法撤销。文件书脊图片不受影响。';
      return;
    }
    act(async()=>{
      const active=state.preferences.activeId===draft.id,next=await api.themeDelete(draft.id);
      if(active)await shelf.refresh?.();
      await publish(next);await selectDraft(state.preferences.activeId);
      if(next.preservedPath)toast(`已移除主题，原配置保存在 ${next.preservedPath}`);
    });
  };
  $('theme-export').onclick = () => act(async () => { if (await api.themeExport(draft.id)) toast('已导出保存的主题'); });
  $('theme-import').onclick = () => act(async () => { const theme = await api.themeImport(); if (theme) { await publish(); await selectDraft(theme.id); } });
  let closing=false;
  async function close() { if(busy||selecting||closing)return;closing=true;try{namesControl?.commit();if(JSON.stringify(draft)!==draftBaseline && !await shelf.confirmExit?.())return;overlay.classList.add('hidden');}finally{closing=false;} }
  $('theme-close').onclick = close; overlay.querySelector('.overlay-backdrop').onclick = close;
  overlay.addEventListener('keydown', event => { event.stopPropagation(); if (event.key === 'Escape') close(); });
  let previewWidth=0;
  window.addEventListener('resize',schedulePreview);
  new ResizeObserver(entries=>{
    const width=entries[0].contentRect.width;
    if(width>0 && Math.abs(width-previewWidth)>.5) {previewWidth=width;if(draft && !overlay.classList.contains('hidden'))preview();}
  }).observe($('theme-preview'));
  async function open(category,layerId){
    await shelf.flushView?.();
    if(layerId!==undefined)decorationLayerId=layerId;
    if(categories[category]||category==='crossLayer'){
      section=category==='crossLayer'?'decorations':category;
      selected=category==='crossLayer'?'X01':category==='decorations'?'D01':'B01';
    }
    overlay.classList.remove('hidden');
    state=await api.themeState('list');
    const requested=layerId===undefined?state.requestedActiveId:state.theme.id;
    const id=state.list.some(entry=>entry.id===requested)?requested:state.preferences.activeId;
    refreshList(id);
    await selectDraft(id,true);
  }
  return { open:(category,layerId)=>act(()=>open(category,layerId)), openPackageHelp, refreshPlaced, reload: async next => publish(next), getState: () => state,
    syncShelfScale:(id,value)=>{
      if(draft?.id!==id)return;draft.shelf.widthScale=value;
      if(!overlay.classList.contains('hidden')){
        for(const selector of ['theme-shelf-scale-number','theme-shelf-scale-slider'])if($(selector))$(selector).value=String(Math.round(value*100));
        schedulePreview();
      }
    },
  };
}
