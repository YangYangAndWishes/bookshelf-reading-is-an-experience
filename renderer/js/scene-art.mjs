// Original, layered 2D artwork. Only painted SVG shapes receive pointer input.
// No uploaded scripts, WebGL context, perpetual timer or external asset required.
import { decorationBackgroundLayers } from './decoration-background.mjs';
import { artworkView } from './artwork-model.mjs';
export {defaultDecorationRows} from './decoration-footprint.mjs';
let serial = 0;
const ns = 'http://www.w3.org/2000/svg';

// All positions must be in the same coordinate space. Negative clip insets
// let the source image extend past its nominal box within the reserved rows.
export function clipShelfArtwork(object, top, height, rowTop, boardBottom) {
  object.style.setProperty('--scene-top-clip', `${rowTop-top}px`);
  object.style.setProperty('--scene-bottom-clip', `${top+height-boardBottom}px`);
}

// The nominal SVG keeps its anchor. The outer clip and preview outline follow
// the measured content plus padding without assigning that width to layout.
export function displayShelfFrame(object,frame,width,artTop,scale,outline=false){
  object.style.setProperty('--scene-left-clip',`${frame.left*scale}px`);
  object.style.setProperty('--scene-right-clip',`${(width-frame.left-frame.width)*scale}px`);
  if(!outline)return;
  let border=object.querySelector(':scope > .decoration-display-frame');
  if(!border){border=document.createElement('div');border.className='decoration-display-frame';object.append(border);}
  Object.assign(border.style,{left:`${frame.left*scale}px`,top:`${(frame.top-artTop)*scale}px`,width:`${frame.width*scale}px`,height:`${frame.height*scale}px`});
}

function drawing(width, height, label, markup, motion) {
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
  svg.setAttribute('aria-label', label);
  svg.setAttribute('role', 'button'); svg.setAttribute('tabindex', '0');
  svg.classList.add('scene-art'); svg.innerHTML = markup;
  svg.dataset.kind = motion;
  let animations = [];
  const play = () => {
    if(svg.dataset.interaction==='fade-out') {svg.dispatchEvent(new CustomEvent('foreground-fade',{bubbles:true}));return;}
    if (svg.playUploadedAnimation) { svg.playUploadedAnimation(); return; }
    if (svg.dataset.interaction === 'none') return;
    if (animations.some(a => a.playState === 'running')) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    svg.dataset.playing = 'true';
    const custom = ['sway', 'bounce'].includes(svg.dataset.interaction);
    const target=svg.dataset.fixedPlacement==='true'?svg.querySelector('[data-fixed-motion]'):svg;
    animations = (custom ? [target] : [...svg.querySelectorAll('[data-motion]')]).map((part, index) => {
      const type = part.dataset.motion;
      const frames = reduced ? [{opacity:1},{opacity:.55},{opacity:1}] : custom ? (svg.dataset.interaction === 'bounce' ? [{transform:'translateY(0)'},{transform:'translateY(-14px)'},{transform:'translateY(0)'}] : [{transform:'rotate(0deg)'},{transform:'rotate(-5deg)'},{transform:'rotate(5deg)'},{transform:'rotate(0deg)'}]) : type === 'blink'
        ? [{ transform: 'scaleY(1)' }, { transform: 'scaleY(.08)', offset: .3 }, { transform: 'scaleY(1)', offset: .5 }, { transform: 'scaleY(1)' }]
        : [{ transform: 'rotate(0deg)' }, { transform: `rotate(${reduced ? 0 : type === 'tail' ? -18 : type === 'crown' ? 9 : 5}deg)`, offset: .2 },
          { transform: `rotate(${reduced ? 0 : type === 'tail' ? 12 : type === 'crown' ? -7 : -4}deg)`, offset: .46 }, { transform: 'rotate(1deg)', offset: .72 }, { transform: 'rotate(0deg)' }];
      return part.animate(frames, { duration: reduced ? 600 : motion === 'pothos' ? 1900 : 1500, delay: reduced ? 0 : index * 35, easing: 'ease-in-out' });
    });
    Promise.allSettled(animations.map(a => a.finished)).then(() => { delete svg.dataset.playing; });
  };
  svg.playInteraction = play;
  svg.addEventListener('click', event => { event.stopPropagation(); play(); });
  svg.addEventListener('keydown', event => {
    event.stopPropagation();
    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); play(); }
  });
  svg.addEventListener('dragstart', event => {if(!svg.closest('.spine-decoration'))event.preventDefault();});
  return svg;
}

// Theme data chooses a whitelisted drawing or normalized raster asset, never code.
export function themeObjectArt(resource, height = 620, bookHeight = 280, {fixedPlacement=false, shelfViewport=false} = {}) {
  let art;
  if (resource.image) {
    art = drawing(resource.imageWidth || 260, resource.imageHeight || height, '单击播放互动', '<g data-motion="image"></g>', 'image');
    const image = document.createElementNS(ns, 'image');
    image.setAttribute('href', resource.image);
    image.setAttribute('width', resource.imageWidth || 260); image.setAttribute('height', resource.imageHeight || height);
    image.style.pointerEvents = 'visiblePainted'; art.querySelector('g').append(image);
    art.querySelector('g').style.transformOrigin = 'center bottom';
  }
  else art = drawing(260, height, '跨层占位', `<rect width="260" height="${height}" fill="transparent"/>`, 'empty');
  if (!resource.image && !resource.visual) {
    const background=decorationBackgroundLayers(resource).length>0;
    art.querySelector('rect')?.setAttribute('fill',background?'transparent':resource.color || 'transparent');
    if(background)art.querySelector('rect')?.setAttribute('pointer-events','none');
  }
  const builtin = resource.useBuiltinInteraction ?? (!!resource.interaction && resource.interaction !== 'none');
  art.dataset.interaction = builtin ? resource.interaction || 'natural' : 'none';
  if(art.dataset.interaction==='fade-out')art.setAttribute('aria-label','单击淡出景片，可在顶部导航栏还原');
  if (!builtin && resource.animation?.frames?.length > 1 && resource.image) {
    const image = art.querySelector('image'), frames=resource.animation.frames;
    const total=frames.reduce((sum,frame)=>sum+frame.duration,0);
    art.playUploadedAnimation = () => {
      if (art.dataset.playing) return;
      const started=performance.now(); art.dataset.playing='true';
      const tick=()=>{
        const elapsed=performance.now()-started;
        const bounds=art.getBoundingClientRect();
        if (!art.isConnected || elapsed>=total || document.hidden || bounds.bottom<=0 || bounds.top>=innerHeight || bounds.right<=0 || bounds.left>=innerWidth) { image.setAttribute('href',resource.image); delete art.dataset.playing; return; }
        let end=0;
        const frame=frames.find(frame=>(end+=frame.duration)>elapsed) || frames[0];
        if(image.getAttribute('href')!==frame.image) image.setAttribute('href',frame.image);
        requestAnimationFrame(tick);
      };
      tick();
    };
  }
  art.style.transformOrigin = 'center bottom';
  if (resource.fit === 'stretch') art.setAttribute('preserveAspectRatio', 'none');
  art.dataset.sourceViewBox=art.getAttribute('viewBox');
  art.dataset.baseAspect = art.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
  if(shelfViewport) art.dataset.shelfViewport='true';
  if(fixedPlacement) {
    // Animate inside the fixed foreground viewport, never translate its root.
    art.dataset.fixedPlacement='true';
    const motion=document.createElementNS(ns,'g');motion.dataset.fixedMotion='true';
    motion.style.transformOrigin='center bottom';motion.style.transformBox='view-box';
    for(const child of [...art.children])if(child.tagName.toLowerCase()!=='defs')motion.append(child);
    art.append(motion);
  }
  updateArtwork(art, resource.artwork);
  return art;
}

// Reuse the same image and clip nodes while dragging; only geometry changes.
export function updateArtwork(art, artwork, {revealCrop=false, fixedViewBox} = {}) {
  const {crop,view,mirror,cropped,edited,vertical,originY}=artworkView(art.dataset.sourceViewBox.split(' ').map(Number),artwork);
  let group=art.querySelector(':scope > [data-artwork-content]');
  if(cropped || vertical!==1) {
    if(!group) {
      const defs=document.createElementNS(ns,'defs'),clip=document.createElementNS(ns,'clipPath'),rect=document.createElementNS(ns,'rect');
      const id=`artwork-crop-${++serial}`;clip.id=id;clip.setAttribute('clipPathUnits','userSpaceOnUse');clip.append(rect);defs.append(clip);
      group=document.createElementNS(ns,'g');group.dataset.artworkContent=id;
      for(const child of [...art.children]) if(child.tagName.toLowerCase()!=='defs')group.append(child);
      art.append(defs,group);
    }
    if(cropped)group.setAttribute('clip-path',`url(#${group.dataset.artworkContent})`);
    else group.removeAttribute('clip-path');
    const rect=art.querySelector(`#${group.dataset.artworkContent} rect`);
    for(const [key,value] of Object.entries(crop))rect.setAttribute(key,value);
  } else group?.removeAttribute('clip-path');
  if(vertical!==1)group.setAttribute('transform',`translate(0 ${originY*(1-vertical)}) scale(1 ${vertical})`);
  else group?.removeAttribute('transform');
  if(revealCrop)group?.removeAttribute('clip-path');
  const image=art.querySelector('image');
  if (image) {
    if(mirror)image.setAttribute('transform',`translate(${2*crop.x+crop.width} 0) scale(-1 1)`);
    else image.removeAttribute('transform');
  }
  art.setAttribute('viewBox',fixedViewBox || view.join(' '));
  if(edited) art.dataset.edited='true'; else delete art.dataset.edited;
  // A placed decoration is clipped by the shelf reservation, not its SVG box.
  art.style.overflow=edited&&art.dataset.shelfViewport!=='true'?'hidden':'';
  art.setAttribute('preserveAspectRatio',edited?'xMidYMid meet':art.dataset.baseAspect || 'xMidYMid meet');
  return art;
}

// Crop only horizontal blank margins; vertical anchors remain on shelf boards.
export function fitCrossArtwork(art) {
  if(art.dataset.edited) return;
  if (art.dataset.kind !== 'image' && art.dataset.kind !== 'empty') {
    const bounds = art.getBBox();
    if (bounds.width > 0) {
      const view = art.viewBox.baseVal;
      art.setAttribute('viewBox', `${bounds.x - 1} ${view.y} ${bounds.width + 2} ${view.height}`);
    }
  }
  art.setAttribute('preserveAspectRatio', 'none');
}
