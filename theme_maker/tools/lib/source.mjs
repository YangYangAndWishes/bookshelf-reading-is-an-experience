import {readFile,realpath} from 'node:fs/promises';
import {resolve,dirname,isAbsolute,extname} from 'node:path';
import {ensure,plain,inside,readJSON,hash,loadRuntime} from './common.mjs';
import {checkImageDimensions} from './image-requirements.mjs';
const fits=['stretch','contain','cover','tile'];
const bools=['useBuiltinInteraction','crossLayerEnabled','backgroundBooks','hidden'];
const common=['color','file','fit','textColor'];
const interactive=['visual','interaction','useBuiltinInteraction','defaultSize','defaultX','artwork','animation'];
const decoration=['span','crossLayerEnabled','coreLayers','noOccupation','backgroundLayers','backgroundLayer','backgroundBooks','backgroundTitles','renderTitles','backgroundSpines','backgroundCount','width'];
function keys(value,allowed,label){ensure(plain(value),label+' 必须是对象');for(const key of Object.keys(value))ensure(allowed.includes(key),label+' 不支持字段 '+key+'；制作备注请放 metadata 或包外清单。')}
function number(v,min,max,label,integer=false){ensure(typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max&&(!integer||Number.isInteger(v)),label+' 需要'+(integer?'整数':'数值')+' '+min+'–'+max)}
function color(v,label,auto=false){ensure(typeof v==='string'&&(/^#[\da-f]{6}$/i.test(v)||v==='transparent'||auto&&v==='auto'),label+' 需要 #RRGGBB'+(auto?'、auto':'')+' 或 transparent')}
export async function prepareSource(file){
  const {resourcePolicy:policy}=await loadRuntime();
  const imageLimits=policy.images;
  file=resolve(file);const source=await readJSON(file),root=await realpath(dirname(file));
  keys(source,['authoringVersion','name','spines','decorations','crossLayer','d00','shelf','background','plaque','typography','foreground','metadata'],'source');
  ensure([1,2].includes(source.authoringVersion),'authoringVersion 必须为1或2');ensure(typeof source.name==='string'&&source.name.trim().length>0&&source.name.trim().length<=60,'主题名称需为1–60字符');
  if(source.metadata!==undefined)ensure(plain(source.metadata),'metadata 必须是对象，且不会写入主题 ZIP');
  for(const [category,count] of [['spines',36],['decorations',36],['crossLayer',12]])ensure(Array.isArray(source[category])&&source[category].length===count,category+' 必须显式提供 '+count+' 个槽位；待同类别补齐的 D/X 填写 {"enabled":false}。');
  const warnings=[],suspensionReview=[];
  if(source.authoringVersion===2){
    const titles=source.spines.map(r=>r.placeholderTitle);
    ensure(titles.every(t=>typeof t==='string'&&t.trim().length>0&&t.trim().length<=80),'B01–B36 必须全部绑定1–80字符的 placeholderTitle');
    ensure(new Set(titles.map(t=>t.trim())).size>=16,'默认书名至少包含16个不同书名');
    const inventory=source.metadata?.decorationInventory;
    ensure(Array.isArray(inventory),'metadata.decorationInventory 必须记录装饰物语义判断');
    const seen=new Set();
    for(const entry of inventory){
      keys(entry,['slot','name','kind','reason','mountPoint'],'decorationInventory');
      ensure(typeof entry.slot==='string'&&/^(D(?:0[1-9]|[12][0-9]|3[0-6])|X(?:0[1-9]|1[0-2]))$/.test(entry.slot)&&!seen.has(entry.slot),'语义清单槽位无效或重复');seen.add(entry.slot);
      const isD=entry.slot.startsWith('D');
      ensure(entry.kind==='suspended'||(isD?entry.kind==='standing':['draping','hanging'].includes(entry.kind)),entry.slot+' 悬挂物使用 suspended；层板摆放的 D 使用 standing，自然垂落的 X 使用 draping');
      ensure(typeof entry.name==='string'&&entry.name.trim()&&typeof entry.reason==='string'&&entry.reason.trim(),'每个装饰物需填写名称和语义判断依据');
      const resource=source[isD?'decorations':'crossLayer'][Number(entry.slot.slice(1))-1];
      ensure(resource?.enabled!==false,'未使用槽位不得列入语义清单');
      if(entry.kind==='suspended'){
        ensure(typeof entry.mountPoint==='string'&&entry.mountPoint.trim(),entry.slot+' 缺少 mountPoint，请描述与主体一起画出的可见悬挂点');
        ensure(typeof resource?.file==='string'&&resource.file.trim(),entry.slot+' 需要包含悬挂点和主体的图片 file');
        suspensionReview.push({slot:entry.slot,name:entry.name,mountPoint:entry.mountPoint.trim()});
      }else{
        ensure(entry.mountPoint===undefined,entry.slot+' 的 mountPoint 仅用于 suspended 悬挂物');
        if(entry.kind==='hanging')warnings.push({label:entry.slot,message:'旧 hanging 清单兼容构建。修订时请区分 suspended 与 draping，并为悬挂物绘制悬挂点。'});
      }
    }
    for(const [category,prefix]of [['decorations','D'],['crossLayer','X']])source[category].forEach((r,i)=>{if(r.enabled!==false)ensure(seen.has(prefix+String(i+1).padStart(2,'0')),'启用装饰物缺少语义判断：'+prefix+String(i+1).padStart(2,'0'));});
  }
  ensure(Array.isArray(source.foreground),'foreground 必须是数组，无前景时填写 []');
  for(const category of ['shelf','background','plaque','typography'])ensure(plain(source[category]),'缺少 '+category+' 对象');
  const imagePlan=source.metadata?.imagePlan??{};ensure(plain(imagePlan),'metadata.imagePlan 必须是对象');
  const planUsed=new Set(),files=new Map(),assets=[],dimensionAudit=[];
  async function local(ref,font,label,category,owner=label,animated=false){
    ensure(typeof ref==='string'&&ref.length>0&&!isAbsolute(ref)&&!ref.includes('\\')&&!/^[A-Za-z]:/.test(ref),label+' 的 file 必须使用制作目录内的相对路径和 / 分隔符');
    const candidate=resolve(root,ref);ensure(inside(root,candidate)&&candidate!==root,label+' 的素材路径越出制作目录');
    const actual=await realpath(candidate);ensure(inside(root,actual),label+' 的符号链接指向制作目录外');
    let record=files.get(actual);if(!record){const bytes=await readFile(actual);record={bytes,sha256:hash(bytes)};files.set(actual,record)}
    const bytes=record.bytes,ext=extname(ref).slice(1).toLowerCase();
    if(font){ensure(['ttf','otf','woff2'].includes(ext)&&bytes.length<=20*1024*1024,label+' 字体需为 TTF/OTF/WOFF2，且≤20MiB');ensure(['00010000','4f54544f','774f4632','74727565'].includes(bytes.subarray(0,4).toString('hex')),label+' 字体容器签名无效')}
    else{
      ensure(ext==='png',label+' 请提供 PNG；GIF 请先展开为完整 PNG 帧');ensure(bytes.length<=policy.maxImageBytes,label+' PNG 超过64MiB');ensure(bytes.length>=33&&bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),label+' 不是有效PNG');
      const w=bytes.readUInt32BE(16),h=bytes.readUInt32BE(20);ensure(w>0&&h>0&&w*h<=policy.maxSourcePixels,label+' 图片尺寸无效或超过4000万像素');record.size=[w,h];
      if(Object.hasOwn(imagePlan,owner))planUsed.add(owner);
      const audit=checkImageDimensions({width:w,height:h,category,label,policy,target:imagePlan[owner],allowHorizontalTrim:category==='crossLayer'&&!animated});dimensionAudit.push({...audit,file:ref});
      if(audit.downsampled)warnings.push({label,file:ref,message:'原生保存器将按 '+audit.limit.join('×')+' 上限等比缩小；请检查显示清晰度',sourceSize:[w,h],savedSize:audit.expectedSavedSize});
    }
    assets.push({label,category,file:ref,bytes:bytes.length,sha256:record.sha256,...(record.size?{size:record.size}:{})});
    return{...record,data:(font?'data:font/'+ext+';base64,':'data:image/png;base64,')+bytes.toString('base64')};
  }
  async function resource(r,category,label){
    if(['decorations','crossLayer'].includes(category)&&r?.enabled===false){keys(r,['enabled'],label);return {enabled:false,color:'transparent'};}
    const isInteractive=['decorations','crossLayer','foreground'].includes(category);
    const allowed=[...common,...(category==='spines'?['placeholderTitle']:[]),...(isInteractive?interactive:[]),...(['decorations','crossLayer'].includes(category)?[...decoration,'enabled']:[]),...(category==='foreground'?['anchor','x','y','width','opacity','hidden']:[]),...(category==='shelf'?['widthScale','visibleRows','safeInsets','jumpScroll']:[])];
    keys(r,allowed,label);const out=structuredClone(r);delete out.file;
    if(r.enabled!==undefined)ensure(typeof r.enabled==='boolean',label+'.enabled 必须是布尔值');
    if(r.placeholderTitle!==undefined)ensure(typeof r.placeholderTitle==='string'&&r.placeholderTitle.trim().length>0&&r.placeholderTitle.trim().length<=80,label+'.placeholderTitle 需要1–80字符');
    if(r.color!==undefined)color(r.color,label+'.color');if(r.textColor!==undefined)color(r.textColor,label+'.textColor');if(r.fit!==undefined)ensure(fits.includes(r.fit),label+'.fit 无效');
    for(const key of bools)if(r[key]!==undefined)ensure(typeof r[key]==='boolean',label+'.'+key+' 必须是布尔值');
    let image;
    const imageCategory=category==='crossLayer'&&Number(r.span)===1?'decorations':category==='decorations'&&Number(r.span)>=2?'crossLayer':category;
    if(r.file!==undefined){image=await local(r.file,false,label,imageCategory,label,Array.isArray(r.animation?.frames)&&r.animation.frames.length>1);out.image=image.data;ensure(out.image.length<=policy.maxImageDataURLLength,label+' 图片编码超过原生接口预算')}
    if(category==='shelf'){
      if(r.widthScale!==undefined)number(r.widthScale,.3,2,label+'.widthScale');if(r.visibleRows!==undefined)number(r.visibleRows,1,4,label+'.visibleRows',true);
      if(r.jumpScroll!==undefined)ensure(typeof r.jumpScroll==='boolean',label+'.jumpScroll 必须是布尔值');
      if(r.safeInsets!==undefined){keys(r.safeInsets,['top','right','bottom','left'],label+'.safeInsets');for(const[k,v]of Object.entries(r.safeInsets))number(v,0,35,label+'.safeInsets.'+k)}
    }
    if(isInteractive){
      ensure(r.visual===undefined,label+' 内置示例已移除，请使用 file 导入图片');
      if(r.interaction!==undefined)ensure(['none','natural','sway','bounce',...(category==='foreground'?['fade-out']:[])].includes(r.interaction),label+'.interaction 无效');
      if(r.defaultSize!==undefined)number(r.defaultSize,.1,2,label+'.defaultSize');if(r.defaultX!==undefined)number(r.defaultX,0,100,label+'.defaultX');
      if(r.artwork!==undefined){
        const sides=['left','top','right','bottom'];
        const extensions=category==='foreground'?[]:['scaleY','padding','frameWidth','frameLeft','syncRange'];
        keys(r.artwork,['x','y','scale',...sides,'mirror',...extensions],label+'.artwork');
        for(const[k,v]of Object.entries(r.artwork)){
          if(k==='frameWidth')number(v,1,1408,label+'.artwork.frameWidth');
          else if(k==='frameLeft')number(v,-100000,100000,label+'.artwork.frameLeft');
          else if(k==='mirror'||k==='syncRange')ensure(typeof v==='boolean',label+'.artwork.mirror 必须是布尔值');
          else if(k==='padding'){
            keys(v,sides,label+'.artwork.padding');
            for(const [side,n] of Object.entries(v))number(n,0,Number.MAX_VALUE,label+'.artwork.padding.'+side);
          }else if(k==='scale'||k==='scaleY')number(v,r.artwork.frameWidth ? .000001 : .1,r.artwork.frameWidth?100000:4,label+'.artwork.'+k);
          else if(sides.includes(k))number(v,0,95,label+'.artwork.'+k);
          else number(v,r.artwork.frameWidth?-1e8:-100,r.artwork.frameWidth?1e8:100,label+'.artwork.'+k);
        }
        ensure((r.artwork.left||0)+(r.artwork.right||0)<=95&&(r.artwork.top||0)+(r.artwork.bottom||0)<=95,label+' 裁剪至少保留原尺寸5%');
      }
    }
    if(['decorations','crossLayer'].includes(category)){
      const span=r.span??(category==='crossLayer'?2:1);number(span,1,4,label+'.span',true);ensure(!(span>1&&r.crossLayerEnabled===false),label+' 关闭跨层模式时 span 应为1');
      if(r.width!==undefined)number(r.width,40,1408,label+'.width');if(r.backgroundLayer!==undefined)number(r.backgroundLayer,0,span,label+'.backgroundLayer',true);
      if(r.noOccupation!==undefined)ensure(typeof r.noOccupation==='boolean',label+'.noOccupation 必须是布尔值');
      if(r.coreLayers!==undefined){ensure(Array.isArray(r.coreLayers)&&r.coreLayers.length<=span,label+'.coreLayers 无效');for(const n of r.coreLayers)number(n,1,span,label+'.coreLayers',true);}
      if(r.backgroundLayers!==undefined){ensure(Array.isArray(r.backgroundLayers)&&r.backgroundLayers.length<=span&&new Set(r.backgroundLayers).size===r.backgroundLayers.length,label+'.backgroundLayers 需要不重复的相对层号');for(const v of r.backgroundLayers)number(v,1,span,label+'.backgroundLayers',true)}
      if(r.backgroundTitles!==undefined)ensure(Array.isArray(r.backgroundTitles)&&r.backgroundTitles.length<=60&&r.backgroundTitles.every(v=>typeof v==='string'&&v.trim().length<=80),label+'.backgroundTitles 最多60项，每项最多80字符');
      if(r.backgroundCount!==undefined)number(r.backgroundCount,1,67,label+'.backgroundCount',true);
      if(r.renderTitles!==undefined){
        ensure(plain(r.renderTitles)&&Object.keys(r.renderTitles).length<=36,label+'.renderTitles 必须是旧版样式书名映射');
        for(const[id,title]of Object.entries(r.renderTitles))ensure(/^B(?:0[1-9]|[12][0-9]|3[0-6])$/.test(id)&&typeof title==='string'&&title.trim().length<=80,label+'.renderTitles 需要规范 B 编号及最多80字符书名');
        warnings.push({label,message:'renderTitles 为旧版样式书名覆盖；新制作使用 backgroundSpines 的 styleId/spineText，保留 B.placeholderTitle 默认库。'});
      }
      if(r.backgroundSpines!==undefined){
        ensure(plain(r.backgroundSpines)&&Object.keys(r.backgroundSpines).length<=268,label+'.backgroundSpines 必须是位置映射，不能是界面文本字符串');
        for(const[position,settings]of Object.entries(r.backgroundSpines)){
          const tag=label+'.backgroundSpines.'+position;
          ensure(/^[1-4]:(?:[0-9]|[1-5][0-9]|6[0-6])$/.test(position),tag+' 位置需为相对层号1–4:序号0–66');
          keys(settings,['styleId','styleSelection','spineMode','spineColor','spinePages','spineHeight','spineText','showExtension','spineDataUrl','volumes','volumeDataUrls'],tag);
          if(settings.styleId!==undefined)ensure(/^B(?:0[1-9]|[12][0-9]|3[0-6])$/.test(settings.styleId),tag+'.styleId 需要规范 B01–B36；界面宽松输入不能直接写入 JSON');
          if(settings.styleSelection!==undefined)ensure(['auto','manual'].includes(settings.styleSelection),tag+'.styleSelection 无效');
          if(settings.spineText!==undefined)ensure(typeof settings.spineText==='string'&&settings.spineText.length<=200,tag+'.spineText 需要最多200字符的局部书名');
          if(settings.spineMode!==undefined)ensure(['color','image'].includes(settings.spineMode),tag+'.spineMode 无效');
          if(settings.spineColor!==undefined)color(settings.spineColor,tag+'.spineColor');
          if(settings.spinePages!=null)number(settings.spinePages,0,99999,tag+'.spinePages');
          if(settings.spineHeight!=null)number(settings.spineHeight,0,796,tag+'.spineHeight');
          if(settings.showExtension!==undefined)ensure(typeof settings.showExtension==='boolean',tag+'.showExtension 必须为布尔值');
        }
      }

    }
    if(category==='foreground'){
      ensure(image||r.visual,label+' 前景需要 file 或内置 visual');ensure(r.anchor===undefined||['viewport','shelf'].includes(r.anchor),label+'.anchor 无效');
      const shelf=r.anchor==='shelf';for(const key of ['x','y'])if(r[key]!==undefined)number(r[key],shelf?-100:0,shelf?200:100,label+'.'+key);
      if(r.width!==undefined)number(r.width,.1,100,label+'.width');if(r.opacity!==undefined)number(r.opacity,0,1,label+'.opacity');
    }
    if(r.animation!==undefined){
      keys(r.animation,['frames'],label+'.animation');const frames=r.animation.frames;ensure(image&&Array.isArray(frames)&&frames.length>=2&&frames.length<=240,label+' 动画需要首帧 file 和2–240张完整PNG帧');
      let duration=0,pixels=0;out.animation={frames:[]};
      for(let i=0;i<frames.length;i++){const f=frames[i];keys(f,['file','duration'],label+'.animation.frames['+i+']');number(f.duration,20,10000,label+' 帧时长');const record=await local(f.file,false,label+'.frame'+i,imageCategory,label,true);ensure(record.size[0]===image.size[0]&&record.size[1]===image.size[1],label+' 动画所有原始帧必须同尺寸');if(i===0)ensure(record.sha256===image.sha256,label+' 资源 file 必须对应动画首帧');duration+=f.duration;const limit=imageLimits[imageCategory];const k=Math.min(1,limit[0]/record.size[0],limit[1]/record.size[1]);pixels+=Math.max(1,Math.round(record.size[0]*k))*Math.max(1,Math.round(record.size[1]*k));out.animation.frames.push({image:record.data,duration:f.duration})}
      ensure(duration<=policy.animation.maxDuration&&pixels<=policy.animation.maxPixels,label+' 动画超过60秒或2.56亿保存像素，请减少帧数或主动缩小画面，不会自动降低清晰度');
      if(r.useBuiltinInteraction===true)warnings.push({label,message:'内置互动开启时，上传帧动画不会播放；请确认此选择符合设计。'});
    }
    return out;
  }
  const native={version:1,name:source.name.trim(),spines:{},decorations:{},crossLayer:{},foreground:[]};
  for(const [category,prefix] of [['spines','B'],['decorations','D'],['crossLayer','X']])for(let i=0;i<source[category].length;i++){const slot=prefix+String(i+1).padStart(2,'0');native[category][slot]=await resource(source[category][i],category,slot)}
  const d00=source.d00??{color:'transparent',span:1};keys(d00,['color','span','backgroundLayers','backgroundLayer','backgroundTitles','renderTitles','backgroundSpines','backgroundCount','defaultSize','defaultX'],'d00');ensure((d00.color??'transparent')==='transparent'&&(d00.span??1)===1,'D00 必须透明且单层');native.decorations.D00=await resource({...d00,color:'transparent',span:1},'decorations','D00');
  for(const category of ['shelf','background','plaque'])native[category]=await resource(source[category],category,category);
  for(let i=0;i<source.foreground.length;i++)native.foreground.push(await resource(source.foreground[i],'foreground','foreground['+i+']'));
  const t=source.typography;keys(t,['family','color','file','fontName'],'typography');ensure(t.family===undefined||['sans-serif','serif','monospace'].includes(t.family),'typography.family 无效');if(t.color!==undefined)color(t.color,'typography.color',true);ensure(t.fontName===undefined||typeof t.fontName==='string'&&t.fontName.length<=100,'fontName 最多100字符');native.typography={family:t.family??'sans-serif',color:t.color??'auto'};if(t.file){native.typography.fontData=(await local(t.file,true,'typography','font')).data;native.typography.fontName=t.fontName??'导入字体'}
  for(const label of Object.keys(imagePlan))ensure(planUsed.has(label),'imagePlan 没有对应的图片资源：'+label+'；请核对 B01/D01/X01、background/shelf/plaque 或 foreground[0] 等键名');
  if(source.authoringVersion===2){
    const seen=new Map();for(const asset of assets.filter(a=>/^[DX]\d\d$/.test(a.label))){ensure(!seen.has(asset.sha256),'装饰物重复：'+asset.label+' 与 '+seen.get(asset.sha256)+' 使用同一图像，请将重复槽位设为 enabled:false，由保存器在同类别内补齐');seen.set(asset.sha256,asset.label);}
  }else warnings.push({message:'旧 authoringVersion 1 按兼容方式构建；新制作请升级为2并补齐默认书名和装饰语义清单。'});
  return{native,source,assets,warnings,dimensionAudit,suspensionReview};
}
