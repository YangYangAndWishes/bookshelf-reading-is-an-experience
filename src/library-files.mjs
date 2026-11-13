import { readdir } from 'node:fs/promises';
import { join, extname, relative, isAbsolute } from 'node:path';

const TYPES = { '.pdf': 'pdf', '.epub': 'epub', '.txt': 'txt', '.mobi': 'mobi', '.md': 'md', '.markdown': 'md' };
export const bookTypeOf = (ext) => TYPES[ext.toLowerCase()] || null;

export function isUnder(folder, file) {
  const rel = relative(folder, file);
  return rel === '' || (rel !== '..' && !rel.startsWith(`..\\`) && !rel.startsWith('../') && !isAbsolute(rel));
}

// Never turn an unreadable directory (including a child) into an empty library.
export async function walkFiles(dir, out = [], readDirectory = readdir) {
  const entries = await readDirectory(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walkFiles(full, out, readDirectory);
    else if (entry.isFile() && bookTypeOf(extname(entry.name))) out.push(full);
  }
  return out;
}

export async function inspectFolder(folder, spines, scan = walkFiles) {
  try {
    const files = await scan(folder);
    const present = new Set(files);
    return {
      files,
      missing: spines.filter((d) => !d.decoration && isUnder(folder, d.path) && !present.has(d.path)).map((d) => d.path),
      warning: null,
    };
  } catch (err) {
    return { files: [], missing: [], warning: `暂时无法读取 ${folder}，已保留书架记录（${err.code || err.message}）。` };
  }
}
// A fresh operation shares directory results, including failures, across
// overlapping subscriptions. No directory is traversed twice in that round.
export function directoryScanner(readDirectory=readdir) {
  const directories=new Map();
  return dir=>walkFiles(dir,[],(path,options)=>{
    if(!directories.has(path))directories.set(path,readDirectory(path,options));
    return directories.get(path);
  });
}
