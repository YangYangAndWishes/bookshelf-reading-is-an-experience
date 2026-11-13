import { readFile } from 'node:fs/promises';
import { basename, dirname, extname, join, isAbsolute } from 'node:path';

// ---------------------------------------------------------------------------
// 与 txt.mjs 相同的解码策略：先 UTF-8，出现替换字符再回退 GBK。
// ---------------------------------------------------------------------------
function decodeBuffer(buf) {
  let s = new TextDecoder('utf-8', { fatal: false }).decode(buf);
  if (s.includes('\uFFFD')) {
    try {
      s = new TextDecoder('gbk', { fatal: false }).decode(buf);
    } catch {
      /* keep utf-8 result */
    }
  }
  // 统一换行：Windows 上写的 .md（以及 git 检出的 CRLF 工作区）必须是 LF，
  // 否则 front matter（--- 后面跟 \r\n）和标题正则都匹配不上。
  return s.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function decodeEntities(input) {
  return String(input)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.svg'];
const IMAGE_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
};

// ---------------------------------------------------------------------------
// front matter（--- 包裹的简单 key: value）
// ---------------------------------------------------------------------------
function parseFrontMatter(raw) {
  const m = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(raw);
  if (!m) return { meta: {}, body: raw };
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = /^([A-Za-z_][\w-]*)[ \t]*:[ \t]*(.*)$/.exec(line.trim());
    if (!kv) continue;
    let value = kv[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (value) meta[kv[1].toLowerCase()] = value;
  }
  return { meta, body: raw.slice(m[0].length) };
}

// ---------------------------------------------------------------------------
// Markdown → 纯文本（阅读器按纯文本排版，因此这里去掉标记、保留结构）
// ---------------------------------------------------------------------------
function markdownToText(md) {
  let s = md.replace(/\r\n?/g, '\n');

  // 1) 先把代码块/行内代码抽出来，避免其中的符号被当成 Markdown 标记
  const stash = [];
  const keep = (text) => {
    stash.push(text);
    return `\u0000S${stash.length - 1}\u0000`;
  };
  s = s.replace(
    /^([ \t]*)(```+|~~~+)[^\n]*\n([\s\S]*?)^[ \t]*\2[ \t]*$/gm,
    (_all, _indent, _fence, code) => keep(code.replace(/\n$/, '')),
  );
  s = s.replace(/`{1,2}([^`\n]+)`{1,2}/g, (_all, code) => keep(code));

  // 2) 图片 / 链接 → 保留可见文字
  s = s.replace(/!\[([^\]]*)\]\([^)\s]*[^)]*\)/g, '$1');
  s = s.replace(/\[([^\]]*)\]\([^)\s]*[^)]*\)/g, '$1');
  s = s.replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S.*$/gm, ''); // 链接定义行
  s = s.replace(/\[([^\]]*)\]\[[^\]]*\]/g, '$1');

  // 3) 强调 / 删除线
  s = s.replace(/\*\*\*([^*]+)\*\*\*/g, '$1');
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2');
  s = s.replace(/___([^_]+)___/g, '$1');
  s = s.replace(/__([^_]+)__/g, '$1');
  s = s.replace(/(^|[^A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])/g, '$1$2');
  s = s.replace(/~~([^~\n]+)~~/g, '$1');

  // 4) 标题：去掉 # 号，保留文字
  s = s.replace(/^[ \t]{0,3}#{1,6}[ \t]+(.*?)[ \t]*#*[ \t]*$/gm, '$1');
  // setext 标题的下划线
  s = s.replace(/^[ \t]{0,3}(=+|-{2,})[ \t]*$/gm, '');

  // 5) 水平线
  s = s.replace(/^[ \t]{0,3}(?:[-*_][ \t]*){3,}$/gm, '────────');

  // 6) 列表：保留层级与序号
  s = s.replace(/^([ \t]*)[-*+][ \t]+/gm, '$1・');
  s = s.replace(/^([ \t]*)(\d+)[.)][ \t]+/gm, '$1$2. ');
  // 任务列表
  s = s.replace(/^([ \t]*・)[ \t]*\[[ xX]\][ \t]*/gm, '$1');

  // 7) 引用与表格
  s = s.replace(/^[ \t]*>[ \t]?/gm, '');
  s = s.replace(/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm, '');
  s = s.replace(/^[ \t]*\|(.+)\|[ \t]*$/gm, (_all, row) =>
    row
      .split('|')
      .map((c) => c.trim())
      .filter(Boolean)
      .join('  '),
  );

  // 8) 行内 HTML 与实体
  s = s.replace(/<[^>]+>/g, '');
  s = decodeEntities(s);

  // 9) 还原代码
  s = s.replace(/\u0000S(\d+)\u0000/g, (_all, i) => stash[Number(i)] || '');

  // 10) 归一化空行与行尾空格
  s = s
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return s;
}

// ---------------------------------------------------------------------------
// 章节切分：优先按「出现 2 次以上的最浅标题级」切，其次按最浅标题级切，
// 完全没有标题则整体作为一章 —— 与 EPUB 的 flows 结构保持一致。
// ---------------------------------------------------------------------------
function collectHeadings(body) {
  const out = [];
  const re = /^[ \t]{0,3}(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
  let m;
  while ((m = re.exec(body))) {
    out.push({ level: m[1].length, text: decodeEntities(m[2].trim()), index: m.index, length: m[0].length });
  }
  return out;
}

function splitFlows(body, fallbackTitle) {
  const headings = collectHeadings(body);
  if (!headings.length) {
    const text = markdownToText(body);
    return text ? [{ chapterTitle: fallbackTitle, text }] : [];
  }
  const countByLevel = new Map();
  for (const h of headings) countByLevel.set(h.level, (countByLevel.get(h.level) || 0) + 1);
  const levels = [...countByLevel.keys()].sort((a, b) => a - b);
  const splitLevel = levels.find((lv) => countByLevel.get(lv) >= 2) || levels[0];
  const marks = headings.filter((h) => h.level === splitLevel);

  const flows = [];
  const before = body.slice(0, marks[0].index);
  const beforeText = markdownToText(before);
  if (beforeText) flows.push({ chapterTitle: fallbackTitle, text: beforeText });

  marks.forEach((mark, i) => {
    const from = mark.index + mark.length;
    const to = i + 1 < marks.length ? marks[i + 1].index : body.length;
    const text = markdownToText(body.slice(from, to));
    if (text) flows.push({ chapterTitle: mark.text, text });
  });
  return flows;
}

// 用文档里的第一张本地图片作为封面（对齐 EPUB 会提取封面的行为）。
async function findCover(body, baseDir) {
  const re = /!\[[^\]]*\]\(\s*([^)\s]+)(?:\s+"[^"]*")?\s*\)/g;
  let m;
  let checked = 0;
  while ((m = re.exec(body)) && checked < 5) {
    const target = m[1];
    if (/^[a-z]+:\/\//i.test(target) || target.startsWith('data:')) continue;
    const ext = extname(target).toLowerCase();
    if (!IMAGE_EXT.includes(ext)) continue;
    checked += 1;
    const file = isAbsolute(target) ? target : join(baseDir, decodeURIComponent(target));
    try {
      const buf = await readFile(file);
      if (!buf.length || buf.length > 8 * 1024 * 1024) continue;
      return `data:${IMAGE_MIME[ext] || 'image/png'};base64,${buf.toString('base64')}`;
    } catch {
      /* try next */
    }
  }
  return null;
}

/**
 * 解析 Markdown 文件，输出与 EPUB 解析器完全一致的结构，阅读器按同一套逻辑
 * 分页/渲染（floows = 章节，无封面时由界面生成封面）。
 */
export async function getMdData(filePath) {
  const buf = await readFile(filePath);
  const raw = decodeBuffer(buf);
  const { meta, body } = parseFrontMatter(raw);
  const baseDir = dirname(filePath);

  const h1 = /^[ \t]{0,3}#[ \t]+(.+?)[ \t]*#*[ \t]*$/m.exec(body);
  const title = meta.title || (h1 ? decodeEntities(h1[1].trim()) : '') || basename(filePath).replace(/\.(md|markdown)$/i, '');
  const author = meta.author || '';

  const flows = splitFlows(body, title);

  let coverDataUrl = null;
  if (meta.cover) {
    const ext = extname(meta.cover).toLowerCase();
    const file = isAbsolute(meta.cover) ? meta.cover : join(baseDir, meta.cover);
    try {
      const img = await readFile(file);
      if (img.length && img.length <= 8 * 1024 * 1024) {
        coverDataUrl = `data:${IMAGE_MIME[ext] || 'image/png'};base64,${img.toString('base64')}`;
      }
    } catch {
      /* ignore */
    }
  }
  if (!coverDataUrl) coverDataUrl = await findCover(body, baseDir);

  const totalChars = flows.reduce((n, f) => n + f.text.length, 0);
  return {
    title,
    author,
    publisher: '',
    pageCount: Math.max(1, Math.ceil(totalChars / 1000)),
    coverDataUrl,
    flows,
  };
}
