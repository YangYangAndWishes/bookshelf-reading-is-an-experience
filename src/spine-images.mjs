import { createHash, randomUUID } from 'node:crypto';
import { join, normalize, resolve, extname } from 'node:path';
import { readdir, mkdir, readFile, copyFile, rm } from 'node:fs/promises';
import { constants } from 'node:fs';
import { writeAtomic, queueFileOperation } from './atomic-file.mjs';
import { realSpineWidth } from './shelf-layout.mjs';
import { validateVolumeCount } from '../renderer/js/volume-layout.mjs';

const MIME_EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp' };

// Preserve names referenced by shelf/volume records. Legacy files remain a
// backup so an already-running older build cannot lose its source images.
export async function migrateSpineImages(legacyDirectory, directory) {
  const result={copied:[],existing:[],conflicts:[],skipped:[]};
  if(resolve(legacyDirectory)===resolve(directory))return result;
  let entries;
  try{entries=await readdir(legacyDirectory,{withFileTypes:true});}
  catch(error){if(error.code==='ENOENT')return result;throw error;}
  await mkdir(directory,{recursive:true});
  for(const entry of entries) {
    if(!entry.isFile() || !Object.values(MIME_EXT).includes(extname(entry.name).toLowerCase())) {result.skipped.push(entry.name);continue;}
    const bytes=await readFile(join(legacyDirectory,entry.name)),target=join(directory,entry.name);
    await queueFileOperation(target,async()=>{
      try {
        const existing=await readFile(target);
        result[existing.equals(bytes)?'existing':'conflicts'].push(entry.name);return;
      }catch(error){if(error.code!=='ENOENT')throw error;}
      const temporary=join(directory,`.spine-migration-${randomUUID()}.tmp`);
      try {
        await writeAtomic(temporary,bytes);
        try {
          // Never replace an existing upload. Read back the completed copy
          // before reporting success; originals remain available for recovery.
          await copyFile(temporary,target,constants.COPYFILE_EXCL);
          if(!(await readFile(target)).equals(bytes))throw new Error(`书脊图片迁移校验失败：${target}`);
          result.copied.push(entry.name);
        }catch(error) {
          if(error.code!=='EEXIST')throw error;
          result[(await readFile(target)).equals(bytes)?'existing':'conflicts'].push(entry.name);
        }
      }finally{await rm(temporary,{force:true});}
    });
  }
  return result;
}

export function spineImageStem(book) {
  const descriptor = book.descriptor || book;
  const identity = book.path || descriptor.path || book.id || descriptor.id;
  if (!identity) throw new Error('缺少书籍标识，无法保存书脊图片');
  const normalized = normalize(identity);
  const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
  return `book-${createHash('sha256').update(key).digest('hex').slice(0, 32)}`;
}

export function validateBookImage(dataUrl, volumeIndex = null, descriptor = {}) {
  const match = /^data:(image\/(?:png|jpeg|gif|webp));base64,([A-Za-z0-9+/=\r\n]+)$/.exec(String(dataUrl || ''));
  if (!match) throw new Error('书脊图片格式无效，请重新选择 PNG、JPG、GIF 或 WebP 图片');
  if (volumeIndex !== null) {
    const volumes=descriptor.volumes;
    validateVolumeCount(volumes,realSpineWidth(descriptor));
    if (!volumes?.enabled || !Number.isInteger(volumeIndex) || volumeIndex < 0 ||
        volumeIndex >= volumes.count || volumeIndex >= (volumes.items?.length || 0)) throw new Error('分卷序号无效');
  }
  return match;
}

export async function saveBookImage(directory, book, dataUrl, volumeIndex = null, descriptor = book.descriptor || book) {
  const match = validateBookImage(dataUrl, volumeIndex, descriptor);
  const suffix = volumeIndex === null ? '' : `-vol${volumeIndex + 1}`;
  const filename = `${spineImageStem(book)}${suffix}${MIME_EXT[match[1]]}`;
  await writeAtomic(join(directory, filename), Buffer.from(match[2], 'base64'));
  return filename;
}
