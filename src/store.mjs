import { join } from 'node:path';
import { readdir } from 'node:fs/promises';
import {readTransactional as readFile} from './file-transaction-context.mjs';
import { writeAtomic, waitForFile, removeAtomic } from './atomic-file.mjs';
import {ensureLibraryRecovered} from './library-transaction.mjs';

// 持久化结构（阶段1）：
//
//   文件1  bookshelf-folders.json    —— 需要读取的文件夹列表（放入/取下书架维护）
//   总文件 bookshelf-shelf.json      —— 书架内全部书脊的「文件地址 + 所属层」
//                                        { layers: [层id...], spines: [{ path, layer, ...渲染字段 }] }
//   每层   bookshelf-layers/<id>.json —— 单层书架的渲染信息 { id, name(标牌), style }
//   设置   bookshelf-settings.json    —— 全局设置（缩放 / 书架配色 / 字号）
let foldersPath = null;
let shelfPath = null;
let layersDir = null;
let settingsPath = null;
let transactionRoot;

export function initStore(userDataDir,root=userDataDir) {
  transactionRoot=root;
  foldersPath = join(userDataDir, 'bookshelf-folders.json');
  shelfPath = join(userDataDir, 'bookshelf-shelf.json');
  layersDir = join(userDataDir, 'bookshelf-layers');
  settingsPath = join(userDataDir, 'bookshelf-settings.json');
}

async function readJson(file) {
  await ensureLibraryRecovered(transactionRoot);
  await waitForFile(file);
  try {
    const raw = await readFile(file, 'utf8');
    return JSON.parse(raw);
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw new Error(`无法读取保存的数据：${file}。原文件已保留，请检查文件或从备份恢复。`, { cause: err });
  }
}

async function writeJson(file, data) {
  const bytes=JSON.stringify(data);
  await ensureLibraryRecovered(transactionRoot);
  await writeAtomic(file, bytes, {
    validateExisting(raw) {
      try { JSON.parse(raw); }
      catch (err) { throw new Error(`保存文件已损坏，未覆盖原文件：${file}`, { cause: err }); }
    },
  });
}

// ---------------------------------------------------------------------------
// 文件1：文件夹列表 + 每个文件夹的簿记
//
//   folders   需要读取的文件夹列表（放入 / 取下书架维护）
//   ignored   黑名单：{ 文件夹 → [文件绝对路径…] }
//             被用户「取下书架」的文件记在这里，避免每次启动反复询问
//   dirGroups 目录 → 架组：{ 文件夹 → { 目录绝对路径 → 架组 id } }
//             放入文件夹时按「文件所在目录」分组，新文件要落回同一个架组
// ---------------------------------------------------------------------------

export async function loadLibrary() {
  const data = foldersPath ? await readJson(foldersPath) : null;
  if (data !== null && (!Array.isArray(data.folders) || typeof data !== 'object')) {
    throw new Error(`书库数据格式无效：${foldersPath}。原文件已保留。`);
  }
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  return {
    folders: data && Array.isArray(data.folders) ? data.folders : [],
    ignored: obj(data && data.ignored),
    dirGroups: obj(data && data.dirGroups),
    unsubscribed:Array.isArray(data?.unsubscribed)?data.unsubscribed.filter(path=>typeof path==='string'&&data.folders.includes(path)):[],
  };
}

export async function saveLibrary(library) {
  if (!foldersPath) return;
  const { folders = [], ignored = {}, dirGroups = {},unsubscribed=[] } = library || {};
  await writeJson(foldersPath, { folders, ignored, dirGroups,unsubscribed });
}

// ---------------------------------------------------------------------------
// 总文件：书脊地址 + 所属层
// ---------------------------------------------------------------------------

export async function loadShelf() {
  if (!shelfPath) return null;
  const data = await readJson(shelfPath);
  if (data === null) return null;
  if (!Array.isArray(data.spines) || (data.layers !== undefined && !Array.isArray(data.layers))) {
    throw new Error(`书架数据格式无效：${shelfPath}。原文件已保留。`);
  }
  return {
    layers: Array.isArray(data.layers) ? data.layers : [],
    spines: data.spines,
    scene: data.scene,
  };
}

export async function saveShelf(layers, spines, scene) {
  if (!shelfPath) return;
  await writeJson(shelfPath, { layers, spines, ...(scene ? { scene } : {}) });
}

// ---------------------------------------------------------------------------
// 每层书架的渲染信息文件
// ---------------------------------------------------------------------------

export async function loadLayers() {
  if (!layersDir) return [];
  await ensureLibraryRecovered(transactionRoot);
  let files = [];
  try {
    files = await readdir(layersDir);
  } catch (err) {
    if (err.code === 'ENOENT') return [];
    throw err;
  }
  const out = [];
  for (const f of files) {
    if (!f.toLowerCase().endsWith('.json')) continue;
    const data = await readJson(join(layersDir, f));
    if (data && data.id) out.push(data);
  }
  return out;
}

export async function saveLayer(layer) {
  if (!layersDir || !layer || !layer.id) return;
  await writeJson(join(layersDir, `${layer.id}.json`), layer);
}

export async function deleteLayerFile(id) {
  if (!layersDir || !id) return;
  await ensureLibraryRecovered(transactionRoot);
  const file = join(layersDir, `${id}.json`);
  await removeAtomic(file);
}

// ---------------------------------------------------------------------------
// 全局设置
// ---------------------------------------------------------------------------

export async function loadSettings() {
  if (!settingsPath) return {};
  const data = await readJson(settingsPath);
  if (data !== null && (typeof data !== 'object' || Array.isArray(data))) {
    throw new Error(`设置数据格式无效：${settingsPath}。原文件已保留。`);
  }
  return data || {};
}

export async function saveSettings(settings) {
  if (!settingsPath) return;
  await writeJson(settingsPath, settings || {});
}
