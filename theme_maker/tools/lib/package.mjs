import {join} from 'node:path';
import {isDeepStrictEqual} from 'node:util';
import {loadRuntime,withWorkspace,ensure,plain,hash,comparable} from './common.mjs';
import {checkImageDimensions} from './image-requirements.mjs';

export async function validatePackage(bytes){
  const {AdmZip,canvas,ThemeStore,resourcePolicy:policy}=await loadRuntime();
  ensure(bytes.length<=policy.archive.maxBytes,'ZIP 超过256MiB');
  const entries=new AdmZip(bytes).getEntries(),names=new Set(),assets=new Map();
  ensure(entries.length<=policy.archive.maxEntries&&entries.reduce((sum,e)=>sum+e.header.size,0)<=policy.archive.maxExpandedBytes,'ZIP 条目或解压总量超过512MiB');
  for(const e of entries){
    ensure(!e.isDirectory&&!names.has(e.entryName),'不允许目录或重复条目：'+e.entryName);names.add(e.entryName);
    ensure(e.entryName==='theme.json'||/^[a-f0-9]{64}\.(png|ttf|otf|woff2)$/.test(e.entryName),'ZIP 含非原生资源路径：'+e.entryName);
    if(e.entryName!=='theme.json'){
      const data=e.getData();ensure(hash(data)===e.entryName.split('.')[0],'资源哈希不符：'+e.entryName);
      if(e.entryName.endsWith('.png')){
        ensure(data.length>=33&&data.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])),'资源不是 PNG');
        const width=data.readUInt32BE(16),height=data.readUInt32BE(20);ensure(data.length<=policy.maxImageBytes&&width>0&&height>0&&width*height<=policy.maxSourcePixels,'PNG 超过64MiB或4000万像素');
        await canvas.loadImage(data);assets.set(e.entryName,{bytes:data.length,width,height});
      }else{
        ensure(data.length<=20*1024*1024&&['00010000','4f54544f','774f4632','74727565'].includes(data.subarray(0,4).toString('hex')),'字体容器签名无效');assets.set(e.entryName,{bytes:data.length});
      }
    }
  }
  const config=entries.find(e=>e.entryName==='theme.json');ensure(config&&config.header.size<=policy.archive.maxConfigBytes,'缺少有效 theme.json 或超过1MiB');
  const theme=JSON.parse(config.getData().toString('utf8'));ensure(plain(theme)&&theme.version===1,'不支持的主题版本');
  for(const [key,prefix,count,start] of [['spines','B',36,1],['decorations','D',37,0],['crossLayer','X',12,1]]){
    ensure(plain(theme[key])&&Object.keys(theme[key]).length===count,key+' 槽位数量不完整');
    for(let i=start;i<start+count;i++)ensure(plain(theme[key][prefix+String(i).padStart(2,'0')]),key+' 槽位缺失');
  }
  ensure(Array.isArray(theme.foreground),'foreground 必须是数组');ensure(theme.decorations.D00.color==='transparent'&&(theme.decorations.D00.span??1)===1,'D00 必须透明且单层');
  const used=new Set();
  function visit(value){if(!value||typeof value!=='object')return;
    ensure(!Object.hasOwn(value,'image')&&!Object.hasOwn(value,'fontData'),'原生 ZIP 不应内嵌 image/fontData');
    for(const key of ['asset','fontAsset'])if(value[key]){ensure(typeof value[key]==='string'&&assets.has(value[key]),'引用资源缺失：'+value[key]);used.add(value[key])}
    for(const child of Object.values(value))visit(child);
  }visit(theme);
  ensure(used.size===assets.size,'ZIP 含未引用资源');
  const dimensionAudit=[];
  function inspect(resource,category,label){
    if(!resource?.asset)return;
    const actual=assets.get(resource.asset);ensure(actual?.width&&actual?.height,label+' 引用的图片资源无效');
    const owner=category==='crossLayer'&&Number(resource.span)===1?'decorations':category==='decorations'&&Number(resource.span)>=2?'crossLayer':category;
    const animated=resource.animation?.frames?.length>1;
    const audit=checkImageDimensions({width:actual.width,height:actual.height,category:owner,label,policy,allowHorizontalTrim:owner==='crossLayer'&&!animated});
    ensure(!audit.downsampled,label+' ZIP 中图片仍超出所属类别上限，导入会再次缩小');
    dimensionAudit.push(audit);
    if(animated)for(const [i,frame]of resource.animation.frames.entries())inspect(frame,owner,label+'.frame'+i);
  }
  for(const category of ['spines','decorations','crossLayer'])for(const [slot,resource]of Object.entries(theme[category]))inspect(resource,category,slot);
  for(const category of ['shelf','background','plaque'])inspect(theme[category],category,category);
  for(const [i,resource]of theme.foreground.entries())inspect(resource,'foreground','foreground['+i+']');
  const imported=await withWorkspace(async work=>{
    const store=new ThemeStore(join(work,'import'));const view=await store.import(bytes);const result=await store.read(view.id);
    ensure(isDeepStrictEqual(comparable(theme),comparable(result)),'导入会改写主题配置或资源；请用当前构建器重新生成规范化 ZIP');
    const exported=await store.export(view.id);const second=new ThemeStore(join(work,'second'));const next=await second.import(exported);
    ensure(isDeepStrictEqual(comparable(result),comparable(await second.read(next.id))),'主题往返导入不稳定');return result;
  });
  return{passed:true,name:imported.name,version:theme.version,zipBytes:bytes.length,sha256:hash(bytes),slots:{spines:36,decorations:37,crossLayer:12,foreground:theme.foreground.length},enabledSlots:{decorations:Object.entries(theme.decorations).filter(([id,r])=>id!=='D00'&&r.enabled!==false).map(([id])=>id),crossLayer:Object.entries(theme.crossLayer).filter(([,r])=>r.enabled!==false).map(([id])=>id)},defaultTitles:{bound:Object.values(theme.spines).filter(r=>r.placeholderTitle).length,distinct:new Set(Object.values(theme.spines).map(r=>r.placeholderTitle).filter(Boolean)).size},assets:[...assets].map(([file,details])=>({file,...details})),dimensionAudit,checks:['archive structure','content hashes','PNG decode','complete slots','image dimensions and fixed canvas ratios','isolated native import','configuration preserved','stable round trip'],visualAcceptance:false};
}
