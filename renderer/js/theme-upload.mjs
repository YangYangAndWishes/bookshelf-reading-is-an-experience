import {imageDimensions} from './image-dimensions.mjs';
import {THEME_RESOURCE_POLICY,assertThemeImageInput,assertThemeAnimation,themeImageSize} from './theme-resource-limits.mjs';

// Previews and saved resources share one policy. Originals live only in memory.
export async function readThemeImage(file, animated = true, category = 'decorations') {
  assertThemeImageInput(file.size);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const dimensions=imageDimensions(bytes);
  if(dimensions)assertThemeImageInput(bytes.length,dimensions.width,dimensions.height);
  const gif = String.fromCharCode(...bytes.slice(0, 6)).startsWith('GIF8');
  if (!gif) {
    const bitmap=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    try {
      assertThemeImageInput(bytes.length,bitmap.width,bitmap.height);
      const size=themeImageSize(bitmap.width,bitmap.height,category);
      canvas.width=size.width;canvas.height=size.height;
      const context=canvas.getContext('2d',{willReadFrequently:category==='crossLayer'});
      context.drawImage(bitmap,0,0,size.width,size.height);
      let left=0,right=size.width-1;
      if(category==='crossLayer') {
        const pixels=context.getImageData(0,0,size.width,size.height).data;
        let first=size.width,last=-1;
        for(let y=0;y<size.height;y++)for(let x=0;x<size.width;x++)if(pixels[(y*size.width+x)*4+3]>8){first=Math.min(first,x);last=Math.max(last,x);}
        if(last>=first){left=Math.max(0,first-1);right=Math.min(size.width-1,last+1);}
      }
      const output=document.createElement('canvas');
      try {
        output.width=right-left+1;output.height=size.height;
        output.getContext('2d').drawImage(canvas,left,0,output.width,output.height,0,0,output.width,output.height);
        return {image:output.toDataURL('image/png'),imageWidth:output.width,imageHeight:output.height,...(animated?{useBuiltinInteraction:false}:{})};
      }finally{output.width=output.height=1;}
    } finally {bitmap.close();canvas.width=canvas.height=1;}
  }
  if (typeof ImageDecoder === 'undefined') throw new Error('当前运行环境不支持 GIF 解码，请更新应用运行环境');
  const decoder = new ImageDecoder({ data: bytes, type: 'image/gif', preferAnimation: true });
  const canvas=document.createElement('canvas');
  try {
    await decoder.tracks.ready;
    const count = animated ? decoder.tracks.selectedTrack.frameCount : 1;
    assertThemeAnimation(0,0,count);
    const frames=[];let size,elapsed=0;
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i, completeFramesOnly: true });
      try {
        assertThemeImageInput(bytes.length,image.displayWidth,image.displayHeight);
        if(!size){
          size=themeImageSize(image.displayWidth,image.displayHeight,category);
          assertThemeAnimation(size.width*size.height*count,0,count);
          canvas.width=size.width;canvas.height=size.height;
        }
        // One stable full canvas for all frames. Encode and release each decoded
        // frame immediately instead of retaining hundreds of RGBA canvases.
        const context=canvas.getContext('2d');context.clearRect(0,0,size.width,size.height);
        context.drawImage(image,0,0,size.width,size.height);
        const limit=THEME_RESOURCE_POLICY.animation;
        const duration=Math.max(limit.minFrameDuration,Math.min(limit.maxFrameDuration,(image.duration||100000)/1000));
        elapsed+=duration;assertThemeAnimation(size.width*size.height*count,elapsed,count);
        const encoded=canvas.toDataURL('image/png');
        if(encoded.length>THEME_RESOURCE_POLICY.maxImageDataURLLength)throw new Error('动画单帧不能超过 64 MiB');
        frames.push({image:encoded,duration});
      }finally{image.close();}
    }
    return {image:frames[0].image,imageWidth:size.width,imageHeight:size.height,
      ...(frames.length>1?{animation:{frames}}:{}),...(animated?{useBuiltinInteraction:false}:{})};
  } finally {decoder.close();canvas.width=canvas.height=1;}
}
