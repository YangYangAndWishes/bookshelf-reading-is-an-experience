// Original, layered 2D artwork. Only painted SVG shapes receive pointer input.
// No uploaded scripts, WebGL context, perpetual timer or external asset required.
import { decorationBackgroundLayers } from './decoration-background.mjs';
let serial = 0;
const ns = 'http://www.w3.org/2000/svg';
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

export function chairCatArt() {
  const id = `chair-${++serial}`;
  return drawing(360, 500, '椅子上的小猫，单击打个盹', `
    <defs>
      <linearGradient id="${id}-wood" x2="1" y2=".3"><stop stop-color="#654635"/><stop offset=".35" stop-color="#a47b55"/><stop offset=".65" stop-color="#c69c6c"/><stop offset="1" stop-color="#71503a"/></linearGradient>
      <linearGradient id="${id}-cushion" x2="0" y2="1"><stop stop-color="#c9c9a1"/><stop offset="1" stop-color="#7e8b68"/></linearGradient>
      <radialGradient id="${id}-fur" cx=".36" cy=".25" r=".85"><stop stop-color="#f4dfb6"/><stop offset=".6" stop-color="#d8b37e"/><stop offset="1" stop-color="#af8252"/></radialGradient>
      <radialGradient id="${id}-shadow"><stop stop-color="#393125" stop-opacity=".26"/><stop offset="1" stop-color="#393125" stop-opacity="0"/></radialGradient>
    </defs>
    <ellipse cx="184" cy="477" rx="169" ry="20" fill="url(#${id}-shadow)" pointer-events="none"/>
    <g stroke="#684936" stroke-width="2.5" stroke-linejoin="round">
      <path d="M87 307 L65 471 Q66 480 78 475 L116 307 M274 302 L302 466 Q303 475 315 472 L299 292" fill="url(#${id}-wood)"/>
      <path d="M75 333 L292 327 L288 346 L79 352Z" fill="#7b593e"/>
      <path d="M80 282 L65 115 Q64 70 110 51 Q181 23 252 54 Q286 69 289 110 L294 277 L276 279 L268 111 Q266 81 240 71 Q178 49 119 72 Q86 85 87 117 L99 282Z" fill="url(#${id}-wood)"/>
      <path d="M105 106 Q180 74 253 103 L256 137 Q180 111 106 140Z" fill="#a98661"/>
      <g stroke="#b29471" stroke-width="8" stroke-linecap="round"><path d="M116 139 L126 252 M147 131 L154 248 M181 128 L181 246 M215 131 L210 248 M245 141 L235 251"/></g>
      <path d="M90 289 L67 477 Q67 485 81 481 L113 296 M269 290 L284 478 Q285 486 299 480 L292 280" fill="url(#${id}-wood)"/>
      <path d="M58 282 Q170 249 297 275 L316 319 Q193 355 48 325Z" fill="url(#${id}-wood)"/>
      <path d="M60 270 Q179 239 294 265 L310 296 Q191 331 54 304Z" fill="url(#${id}-cushion)" stroke="#697356"/>
      <path d="M64 298 Q184 320 299 292" fill="none" stroke="#e1dfbd" stroke-width="2"/>
      <path d="M60 250 Q54 278 63 286 M296 241 L302 279" fill="none" stroke="#886344" stroke-width="13" stroke-linecap="round"/>
      <path d="M47 233 Q91 229 119 244 L117 257 Q78 249 44 251Z M254 236 Q285 217 313 227 L316 243 Q286 235 260 250Z" fill="url(#${id}-wood)"/>
    </g>
    <ellipse cx="186" cy="287" rx="97" ry="18" fill="#48503c" opacity=".24" pointer-events="none"/>
    <g stroke="#997345" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
      <path d="M100 268 Q91 204 145 198 Q190 190 235 227 Q264 249 237 277 Q194 301 125 280Z" fill="url(#${id}-fur)"/>
      <path d="M122 212 Q120 230 132 239 M143 203 Q139 224 153 235 M166 207 Q161 220 173 231" fill="none" stroke="#ad8154" stroke-width="9"/>
      <g data-motion="tail" style="transform-origin:132px 270px;transform-box:view-box"><path d="M123 272 Q102 284 132 292 Q206 311 246 278 Q265 258 246 248 Q236 247 235 260 Q225 282 166 284" fill="none" stroke="#997345" stroke-width="23"/><path d="M123 272 Q102 284 132 292 Q206 311 246 278 Q265 258 246 248 Q236 247 235 260 Q225 282 166 284" fill="none" stroke="#c6a16c" stroke-width="19"/><path d="M156 288 L152 299 M187 286 L188 297 M215 280 L220 290" stroke="#967044" stroke-width="6"/></g>
      <g data-motion="head" style="transform-origin:233px 269px;transform-box:view-box">
        <path d="M199 228 L198 193 Q211 191 224 212 Q237 207 250 211 L270 193 L269 236 Q282 266 256 279 Q219 294 198 268 Q187 249 199 228Z" fill="url(#${id}-fur)"/>
        <path d="M204 202 L208 224 L218 217Z M263 203 L252 219 L265 226Z" fill="#cb9c8b" stroke="none"/>
        <path d="M226 217 L230 230 M239 216 L239 231 M250 219 L247 231" stroke="#aa7c4f" stroke-width="5"/>
        <path d="M219 256 Q229 248 237 255 Q246 248 259 257 Q255 278 238 278 Q221 278 219 256" fill="#f6e7ca" stroke="none"/>
        <g data-motion="blink" style="transform-origin:238px 245px;transform-box:view-box"><path d="M208 245 Q216 251 223 244 M246 244 Q254 251 261 244" fill="none" stroke="#574538" stroke-width="2.8"/></g>
        <path d="M233 258 L241 258 L237 262Z" fill="#9e7164" stroke="#9e7164"/><path d="M237 262 L237 266 Q231 271 227 266 M237 266 Q242 271 247 266" fill="none" stroke-width="1.3"/>
        <path d="M221 258 L193 253 M222 263 L192 266 M254 258 L280 252 M254 263 L283 265" stroke="#705d47" stroke-width="1"/>
      </g>
      <path d="M159 269 Q171 259 188 266 L211 277 Q212 287 199 289 L167 284Z" fill="#efdbb6"/><path d="M190 278 L187 285 M198 279 L196 287" fill="none" stroke-width="1"/>
    </g>`, 'chair-cat');
}

export function pothosArt(height = 620, bookHeight = 280) {
  const h = Math.max(400, height), id = `pothos-${++serial}`;
  const leaf = (x, y, angle, scale = 1, pale = false) => `<g transform="translate(${x} ${y}) rotate(${angle}) scale(${scale})"><path d="M0 0 C-30 -34 -48 -10 -24 12 Q-5 30 0 44 Q6 30 23 10 C46 -16 24 -30 0 0Z" fill="url(#${id}-${pale ? 'light' : 'leaf'})" stroke="#36533a" stroke-width=".9"/><path d="M0 2 L0 38 M0 14 L-17 3 M0 22 L15 10" stroke="#d0cf8c" stroke-width="1.1" opacity=".55" fill="none"/></g>`;
  let vines = '';
  for (let v = 0; v < 3; v++) {
    const x = [64, 151, 196][v], end = h - [65, 30, 155][v];
    let leaves = '', stem = '';
    const bend = t => x + Math.sin(t * 5 + v) * 17 + Math.sin(t * 2.5) * (v === 0 ? -15 : 8);
    for (let step = 0; step <= 30; step++) {
      const t = step / 30;
      stem += `${step ? 'L' : 'M'}${bend(t).toFixed(1)} ${(90 + t * (end - 90)).toFixed(1)} `;
    }
    const n = Math.floor((end - 90) / 69);
    for (let i = 0; i < n; i++) {
      const t = (i + .55) / n, y = 90 + t * (end - 90);
      leaves += leaf(bend(t), y, (i % 2 ? -43 : 38) + Math.sin(i + v) * 18, .72 + Math.sin(i * 2 + v) * .13, (i + v) % 4 === 0);
    }
    vines += `<g data-motion="vine" style="transform-origin:${x}px 82px;transform-box:view-box"><path d="${stem}" fill="none" stroke="#4c6c3b" stroke-width="2.4"/>${leaves}</g>`;
  }
  let crown = '';
  for (let i = 0; i < 11; i++) crown += leaf(74 + (i % 5) * 26, 74 - Math.sin(i * 1.9) * 27, -110 + i * 29, .85, i % 3 === 0);
  return drawing(260, h, '跨层装饰物：单击摇动枝叶，拖动移动整个占位', `
    <defs>
      <linearGradient id="${id}-leaf" x2="1" y2="1"><stop stop-color="#6b8950"/><stop offset=".5" stop-color="#496f3d"/><stop offset="1" stop-color="#254e35"/></linearGradient>
      <linearGradient id="${id}-light" x2="1" y2="1"><stop stop-color="#b2bb75"/><stop offset=".5" stop-color="#829b50"/><stop offset="1" stop-color="#49713c"/></linearGradient>
      <linearGradient id="${id}-pot"><stop stop-color="#9f603f"/><stop offset=".35" stop-color="#d6a078"/><stop offset=".65" stop-color="#c48b63"/><stop offset="1" stop-color="#905137"/></linearGradient>
      <linearGradient id="${id}-shade" x2="1" y2="0"><stop stop-color="#1e3528" stop-opacity="0"/><stop offset=".5" stop-color="#1e3528" stop-opacity=".22"/><stop offset="1" stop-color="#1e3528" stop-opacity="0"/></linearGradient>
    </defs>
    <ellipse cx="130" cy="177" rx="72" ry="8" fill="#332d22" opacity=".16" pointer-events="none"/>
    <path d="M69 99 L84 163 Q130 187 177 163 L190 99Z" fill="url(#${id}-pot)" stroke="#905b40" stroke-width="1.6"/>
    <path d="M88 119 L96 158 M101 123 L107 163" stroke="#ecc6a0" stroke-width="3" opacity=".25"/>
    <ellipse cx="130" cy="100" rx="62" ry="16" fill="#c59169" stroke="#925a3e" stroke-width="2"/>
    <ellipse cx="130" cy="98" rx="52" ry="11" fill="#55442e"/>
    <g data-motion="crown" style="transform-origin:130px 99px;transform-box:view-box">${crown}</g>
    ${vines}`, 'pothos');
}

// Theme data chooses a whitelisted drawing or normalized raster asset, never code.
export function themeObjectArt(resource, height = 620, bookHeight = 280, {fixedPlacement=false} = {}) {
  let art;
  if (resource.image) {
    art = drawing(resource.imageWidth || 260, resource.imageHeight || height, '单击播放互动', '<g data-motion="image"></g>', 'image');
    const image = document.createElementNS(ns, 'image');
    image.setAttribute('href', resource.image);
    image.setAttribute('width', resource.imageWidth || 260); image.setAttribute('height', resource.imageHeight || height);
    image.style.pointerEvents = 'visiblePainted'; art.querySelector('g').append(image);
    art.querySelector('g').style.transformOrigin = 'center bottom';
  } else if (resource.visual === 'chair-cat') art = chairCatArt();
  else if (resource.visual === 'pothos') art = pothosArt(height, bookHeight);
  else art = drawing(260, height, '跨层占位', '<rect width="260" height="100%" fill="transparent"/>', 'empty');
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
  if (resource.fit === 'stretch' || resource.visual === 'pothos') art.setAttribute('preserveAspectRatio', 'none');
  art.dataset.sourceViewBox=art.getAttribute('viewBox');
  art.dataset.baseAspect = art.getAttribute('preserveAspectRatio') || 'xMidYMid meet';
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
export function updateArtwork(art, artwork) {
  const a = artwork || {}, [vx,vy,vw,vh] = art.dataset.sourceViewBox.split(' ').map(Number);
  const left=Number(a.left)||0,top=Number(a.top)||0,right=Number(a.right)||0,bottom=Number(a.bottom)||0;
  const scale=Math.max(.1,Math.min(4,Number(a.scale)||1));
  const w=vw*Math.max(.05,1-(left+right)/100),h=vh*Math.max(.05,1-(top+bottom)/100);
  let group=art.querySelector(':scope > [data-artwork-content]');
  if(left || top || right || bottom) {
    if(!group) {
      const defs=document.createElementNS(ns,'defs'),clip=document.createElementNS(ns,'clipPath'),rect=document.createElementNS(ns,'rect');
      const id=`artwork-crop-${++serial}`;clip.id=id;clip.setAttribute('clipPathUnits','userSpaceOnUse');clip.append(rect);defs.append(clip);
      group=document.createElementNS(ns,'g');group.dataset.artworkContent=id;
      for(const child of [...art.children]) if(child.tagName.toLowerCase()!=='defs')group.append(child);
      art.append(defs,group);
    }
    group.setAttribute('clip-path',`url(#${group.dataset.artworkContent})`);
    const rect=art.querySelector(`#${group.dataset.artworkContent} rect`);
    rect.setAttribute('x',vx+vw*left/100);rect.setAttribute('y',vy+vh*top/100);rect.setAttribute('width',w);rect.setAttribute('height',h);
  } else group?.removeAttribute('clip-path');
  const edited=Object.entries(a).some(([key,value])=>Number(value)!==(key==='scale'?1:0));
  const x=vx+vw*left/100+(w-w/scale)/2-(Number(a.x)||0)*w/100;
  const y=vy+vh*top/100+(h-h/scale)-(Number(a.y)||0)*h/100;
  art.setAttribute('viewBox',`${x} ${y} ${w/scale} ${h/scale}`);
  if(edited) art.dataset.edited='true'; else delete art.dataset.edited;
  art.style.overflow=edited?'hidden':'';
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
