// Version 1 is the format written by the embedded editor. Validate semantics,
// not resource budgets: no byte, layer-count, text-length or pixel-count cap.
const fail = field => { throw new Error(`工程文件内容无效：${field}`); };
const object = (v,field) => { if(!v || typeof v!=='object' || Array.isArray(v))fail(field); };
const string = (v,field,empty=true) => { if(typeof v!=='string' || (!empty&&!v.trim()))fail(field); };
const number = (v,field,min=-Infinity,max=Infinity) => { if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(field); };
const positive = (v,field) => { number(v,field);if(v<=0)fail(field); };
const boolean = (v,field) => { if(typeof v!=='boolean')fail(field); };
const choice = (v,values,field) => { if(!values.includes(v))fail(field); };
function imageSource(src,field){
  string(src,field,false);
  // Projects produced by import/export embed their images. Never turn a
  // hand-edited project into an arbitrary file/network fetch.
  const comma=src.indexOf(','),header=src.slice(0,comma),body=src.slice(comma+1);
  if(comma<0||!/^data:image\/(png|jpeg|webp|gif|bmp|avif|x-icon);base64$/i.test(header)||!body||body.length%4!==0||!/^[a-z0-9+/]*={0,2}$/i.test(body))fail(field);
}
export function deserializeDoc(text){
  const parsed=JSON.parse(text);object(parsed,'根对象');
  if(parsed.format!=='bookspine-doc')fail('格式标识');
  if(parsed.version!==1)throw new Error('不支持此工程文件版本');
  const doc=parsed.doc;object(doc,'doc');
  // Canvas dimensions are unsigned-long integers. This is representability,
  // not an application size budget; actual allocation is checked separately.
  for(const key of ['width','height'])if(!Number.isSafeInteger(doc[key])||doc[key]<=0||doc[key]>0xffffffff)fail(key);
  if(!Number.isSafeInteger(doc.width*doc.height))fail('像素坐标无法精确表示');
  const bg=doc.background;object(bg,'background');choice(bg.kind,['solid','linear'],'background.kind');
  for(const key of ['color','from','to'])string(bg[key],`background.${key}`,false);
  number(bg.angle,'background.angle');
  number((bg.angle-90)*Math.PI/180,'background.angle 转换');
  if(!Array.isArray(doc.layers))fail('layers');
  const ids=new Set();
  for(const [i,layer] of doc.layers.entries()){
    const at=`layers[${i}]`;object(layer,at);string(layer.id,at+'.id',false);
    if(ids.has(layer.id))fail(at+'.id 重复');ids.add(layer.id);
    choice(layer.kind,['rect','ellipse','triangle','text','image'],at+'.kind');
    string(layer.name,at+'.name');
    for(const key of ['x','y','rotation'])number(layer[key],at+'.'+key);
    number(layer.rotation*Math.PI/180,at+'.rotation 转换');
    for(const key of ['w','h'])positive(layer[key],at+'.'+key);
    // Avoid finite operands overflowing in transforms/layout arithmetic.
    for(const v of [layer.x+layer.w,layer.x-layer.w,layer.y+layer.h,layer.y-layer.h])number(v,at+'.transform');
    number(layer.opacity,at+'.opacity',0,1);
    for(const key of ['visible','locked'])boolean(layer[key],at+'.'+key);
    if(layer.kind==='image'){
      imageSource(layer.src,at+'.src');choice(layer.fit,['cover','contain','stretch'],at+'.fit');
      number(layer.radius,at+'.radius',0);boolean(layer.clip,at+'.clip');
    }else{
      string(layer.stroke,at+'.stroke');number(layer.strokeWidth,at+'.strokeWidth',0);
      if(layer.kind==='text'){
        string(layer.text,at+'.text');string(layer.fontFamily,at+'.fontFamily',false);
        string(layer.color,at+'.color',false);positive(layer.fontSize,at+'.fontSize');
        number(layer.fontWeight,at+'.fontWeight',1,1000);positive(layer.lineHeight,at+'.lineHeight');
        number(layer.letterSpacing,at+'.letterSpacing');boolean(layer.vertical,at+'.vertical');
        choice(layer.align,['left','center','right'],at+'.align');
        number(layer.fontSize*layer.lineHeight,at+'.text layout');
        number((layer.fontSize+Math.abs(layer.letterSpacing))*layer.text.length,at+'.text layout');
      }else{string(layer.fill,at+'.fill');number(layer.radius,at+'.radius',0);}
    }
  }
  return doc;
}

export async function prepareProject(text,{loadImage,drawDocument,createCanvas=()=>document.createElement('canvas'),validColor=v=>CSS.supports('color',v)}){
  const doc=deserializeDoc(text),images=new Map();
  for(const value of [doc.background.color,doc.background.from,doc.background.to])if(!validColor(value))fail('背景颜色');
  for(const layer of doc.layers){
    for(const key of ['fill','stroke','color'])if(layer[key] && !(key==='fill'&&layer[key]==='none') && !validColor(layer[key]))fail(`图层 ${layer.id} 的颜色`);
    if(layer.kind==='image'&&!images.has(layer.src)){
      const image=await loadImage(layer.src);
      if(!(image.naturalWidth>0&&image.naturalHeight>0))fail('图片解码');
      images.set(layer.src,image);
    }
  }
  const canvas=createCanvas();
  try{
    canvas.width=doc.width;canvas.height=doc.height;
    if(canvas.width!==doc.width||canvas.height!==doc.height)fail('画布尺寸无法表示');
    let ctx=canvas.getContext('2d');if(!ctx)fail('无法创建画布');
    ctx.fillStyle='#010203';ctx.fillRect(doc.width-1,doc.height-1,1,1);
    const pixel=ctx.getImageData(doc.width-1,doc.height-1,1,1).data;
    if(pixel[0]!==1||pixel[1]!==2||pixel[2]!==3||pixel[3]!==255)fail('当前设备无法创建此画布');
    // Validate a draft render without replacing any live canvas/cache. The
    // thumbnail is disposable; original dimensions and image bytes stay intact.
    const scale=Math.min(1,256/Math.max(doc.width,doc.height));
    canvas.width=Math.max(1,Math.ceil(doc.width*scale));canvas.height=Math.max(1,Math.ceil(doc.height*scale));
    ctx=canvas.getContext('2d');ctx.scale(scale,scale);drawDocument(ctx,doc,images);
    ctx.getImageData(0,0,1,1); // catch an unusable/tainted drawing surface
    return {doc,images};
  }finally{canvas.width=canvas.height=1;}
}
