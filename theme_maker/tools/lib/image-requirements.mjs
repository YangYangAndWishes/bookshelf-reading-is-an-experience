import {ensure,plain} from './common.mjs';

const fixedCategories=['background','shelf','plaque'];
const gcd=(a,b)=>b?gcd(b,a%b):a;
export function generationRequirements(policy){
  return {
    version:1,unit:'physical pixels',reference:policy.reference,
    fixedCanvases:Object.fromEntries(fixedCategories.map(category=>{
      const [width,height]=policy.images[category],d=gcd(width,height);
      return [category,{width,height,ratio:[width/d,height/d],rule:'Exact aspect ratio; source must reach this canvas or be a larger proportional master. No automatic upscaling or stretching.'}];
    })),
    bounds:Object.fromEntries(Object.entries(policy.images).filter(([key])=>!fixedCategories.includes(key)).map(([category,size])=>[category,{maxWidth:size[0],maxHeight:size[1],rule:'Bounding box only. Plan the actual aspect ratio and display size for each image.'}])),
  };
}

export function checkImageDimensions({width,height,category,label,policy,target,allowHorizontalTrim=false}){
  ensure(Number.isSafeInteger(width)&&width>0&&Number.isSafeInteger(height)&&height>0,label+' 图片尺寸无效');
  const limit=policy.images[category];ensure(limit,'未知图片类别：'+category);
  const scale=Math.min(1,limit[0]/width,limit[1]/height);
  const saved=[Math.max(1,Math.round(width*scale)),Math.max(1,Math.round(height*scale))];
  const fixed=generationRequirements(policy).fixedCanvases[category];
  if(fixed){
    ensure(width*fixed.height===height*fixed.width,
      `${label} ${width}×${height} 比例不符：需要 ${fixed.ratio.join(':')}，基准 ${fixed.width}×${fixed.height}；直接保存预计只剩 ${saved.join('×')}。请从母图重新制作，不要拉伸或放大凑尺寸。`);
    ensure(saved[0]===fixed.width&&saved[1]===fixed.height,
      `${label} 分辨率不足：需要至少 ${fixed.width}×${fixed.height} 的同比例母图，当前 ${width}×${height}；工具不会放大补像素。`);
  }
  if(target!==undefined){
    ensure(plain(target)&&Object.keys(target).every(key=>['width','height'].includes(key))&&['width','height'].every(key=>Number.isSafeInteger(target[key])&&target[key]>0),label+' imagePlan 需要正整数 width/height');
    ensure(target.width<=limit[0]&&target.height<=limit[1],label+' imagePlan 超过所属类别上限 '+limit.join('×'));
    ensure(width*target.height===height*target.width,label+' 与 imagePlan 目标比例不符；不要自动拉伸');
    ensure(saved[0]>=target.width&&saved[1]>=target.height,label+' 保存后的有效像素低于 imagePlan 目标 '+target.width+'×'+target.height);
  }
  return {label,category,sourceSize:[width,height],limit,expectedSavedSize:saved,
    ...(fixed?{requiredCanvas:[fixed.width,fixed.height],ratio:fixed.ratio}:{}),
    ...(target?{plannedSize:[target.width,target.height]}:{}),
    ratioVerified:!!fixed||target!==undefined,downsampled:scale<1,allowHorizontalTrim};
}
