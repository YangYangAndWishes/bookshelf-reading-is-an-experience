// Native image decoding runs exclusively in the disposable parser process.
import {createCanvas,loadImage} from '@napi-rs/canvas';
import {imageDimensions} from '../renderer/js/image-dimensions.mjs';
import {THEME_RESOURCE_POLICY, assertThemeImageInput, themeImageSize} from '../renderer/js/theme-resource-limits.mjs';

export async function normalizeThemeImage(data, category) {
  if (typeof data !== 'string' || data.length > THEME_RESOURCE_POLICY.maxImageDataURLLength || !/^data:image\/(png|jpeg|webp|gif);base64,/.test(data)) throw new Error('图片需为 PNG、JPEG、WebP 或 GIF，且不超过 64 MiB');
  const bytes = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
  assertThemeImageInput(bytes.length);
  const dimensions=imageDimensions(bytes);
  if(dimensions)assertThemeImageInput(bytes.length,dimensions.width,dimensions.height);
  const image = await loadImage(bytes);
  assertThemeImageInput(bytes.length,image.width,image.height);
  const size=themeImageSize(image.width,image.height,category);
  const canvas = createCanvas(size.width,size.height);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  if (category === 'crossLayer') {
    const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    let left=canvas.width, right=-1;
    for(let y=0;y<canvas.height;y++) for(let x=0;x<canvas.width;x++) if(pixels[(y*canvas.width+x)*4+3]>8) { left=Math.min(left,x); right=Math.max(right,x); }
    if(right>=left) {
      left=Math.max(0,left-1); right=Math.min(canvas.width-1,right+1);
      if(left>0 || right<canvas.width-1) {
        const tight=createCanvas(right-left+1,canvas.height);
        tight.getContext('2d').drawImage(canvas,left,0,tight.width,canvas.height,0,0,tight.width,canvas.height);
        return tight.toBuffer('image/png');
      }
    }
  }
  return canvas.toBuffer('image/png'); // Only normalized pixels, no source file or metadata.
}
