import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {nativeImage} from 'electron';

// Sample the same original ink and paper pixels in each compositor frame.
// An opaque rectangle can have the right colour and erase all of this contrast.
function compareInk(original,capture,color){
  const a=original.toBitmap(),b=capture.toBitmap();
  assert.equal(a.length,b.length);
  const gray=(p,i)=>p[i]*0.114+p[i+1]*0.587+p[i+2]*0.299;
  let darkest=255,lightest=0;
  for(let i=0;i<a.length;i+=4){
    const v=gray(a,i);
    darkest=Math.min(darkest,v);lightest=Math.max(lightest,v);
  }
  const range=lightest-darkest;
  assert.ok(range>45,'The original crop has no distinguishable strokes');
  // Small, antialiased digits may have gray strokes even on the original page.
  const inkLimit=darkest+range*0.5,paperLimit=lightest-range*0.15;
  const tint=color&&Buffer.from(color.slice(1),'hex').reverse(); // Native bitmap is BGRA on Windows.
  let ink=0,paper=0,oldInk=0,newInk=0,oldPaper=0,newPaper=0,changed=0,tinted=0;
  for(let i=0;i<a.length;i+=4){
    const before=gray(a,i),after=gray(b,i);
    if(before<inkLimit){ink++;oldInk+=before;newInk+=after;}
    if(before>paperLimit){paper++;oldPaper+=before;newPaper+=after;}
    if(Math.abs(a[i]-b[i])+Math.abs(a[i+1]-b[i+1])+Math.abs(a[i+2]-b[i+2])>6)changed++;
    if(tint&&tint.every((v,c)=>Math.abs(b[i+c]-(0.65*a[i+c]+0.35*v))<=4))tinted++;
  }
  assert.ok(ink>=10&&paper>=10,'The crop must include original strokes and paper');
  const pixels=a.length/4;
  return {inkPixels:ink,contrast:(newPaper/paper-newInk/ink)/(oldPaper/paper-oldInk/ink),changed:changed/pixels,...(tint&&{matchingTint:tinted/pixels})};
}

function assertSamePicture(first,second,stage){
  const a=first.toBitmap(),b=second.toBitmap();
  assert.equal(a.length,b.length);
  let maxDifference=0;
  for(let i=0;i<a.length;i++)maxDifference=Math.max(maxDifference,Math.abs(a[i]-b[i]));
  // Fractional display scaling can round a channel one step differently after a page turn.
  assert.ok(maxDifference<=1,`${stage} changed the original picture by ${maxDifference} channel levels`);
  return maxDifference;
}

export async function verifyPdfHighlights(guest,{id,page,work,fragment=''}){
  const js=code=>guest.executeJavaScript(code,true);
  const wrap=`document.querySelector('.pdf-page-wrap[data-pdf-page="${page}"]')`;
  const pos=await js(`(()=>{
    const spans=[...${wrap}.querySelectorAll('span')];
    const el=${fragment?`spans.find(s=>s.textContent.includes(${JSON.stringify(fragment)}))`:
      "spans.filter(s=>/[\\u4e00-\\u9fff]/.test(s.textContent)).sort((a,b)=>b.textContent.length-a.textContent.length)[0]"};
    const r=el.getBoundingClientRect();
    return {index:spans.indexOf(el),text:el.textContent,clip:{x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height),scale:2}};
  })()`);
  const span=`${wrap}.querySelectorAll('span')[${pos.index}]`;
  const frames=()=>js('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
  const select=()=>js(`(()=>{
    const el=${span},range=document.createRange();range.selectNodeContents(el);
    const sel=getSelection();sel.removeAllRanges();sel.addRange(range);
    let copied;document.addEventListener('copy',e=>{copied=sel.toString();e.preventDefault();},{once:true});
    document.execCommand('copy');
    if(getComputedStyle(el,'::selection').color!=='rgba(0, 0, 0, 0)')throw Error('Visible selection glyphs');
    return copied;
  })()`);
  const menu=async(action,marked)=>{
    await js(`(()=>{
      const el=${span},r=el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.x+1,clientY:r.y+1}));
      [...document.querySelectorAll('#cursor-menu .cursor-menu-item')].find(b=>b.textContent===${JSON.stringify(action)}).click();
    })()`);
    for(let attempt=0;attempt<100;attempt++){
      if(await js(`!!${span}.style.backgroundColor===${marked} && getSelection().isCollapsed`))return;
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert.fail('Highlight did not settle: '+action);
  };
  const results=[];
  for(const color of ['#faead3','#2364ae']){
    if(await js('window.__bookshelfDev.annoColor()')!==color){
      await js(`window.__bookshelfDev.setAnnoColor('${color}')`);
      await js(`window.__bookshelfDev.jumpTo(${page})`);
    }
    const shot=async stage=>{
      await frames();
      const {data}=await guest.debugger.sendCommand('Page.captureScreenshot',{format:'png',clip:pos.clip});
      const png=Buffer.from(data,'base64');
      await writeFile(join(work,`${id}-${page}-${pos.index}-${color.slice(1)}-${stage}.png`),png);
      return nativeImage.createFromBuffer(png);
    };
    const original=await shot('original');
    assert.equal(await select(),pos.text);
    const selected=compareInk(original,await shot('selected'));
    await menu('高亮选中文字',true);
    const saved=await shot('saved'),marked=compareInk(original,saved,color);
    await js(`window.__bookshelfDev.jumpTo(${page+2})`);
    await js(`window.__bookshelfDev.jumpTo(${page})`);
    const returned=await shot('returned');
    const returnMaxDifference=assertSamePicture(saved,returned,'Returning to the highlight');
    assert.equal(await select(),pos.text);
    await menu('取消高亮',false);
    const removalMaxDifference=assertSamePicture(original,await shot('removed'),'Removing the highlight');
    assert.ok(selected.changed>0&&selected.contrast>0.40,'Temporary selection hid the text');
    assert.ok(marked.changed>0.15&&marked.contrast>0.55&&marked.matchingTint>0.5,
      `Saved highlight hid the ink or failed to apply ${color} in ${id} p${page}: ${JSON.stringify(marked)}`);
    results.push({color,selected,marked,returnMaxDifference,removalMaxDifference});
  }
  return {index:pos.index,text:pos.text,colors:results};
}
