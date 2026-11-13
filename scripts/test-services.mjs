// Smoke-test the PDF/EPUB/TXT/MOBI services against the generated samples.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPdfInfo } from '../src/services/pdf.mjs';
import { getEpubData } from '../src/services/epub.mjs';
import { getTxtData } from '../src/services/txt.mjs';
import { getMobiData } from '../src/services/mobi.mjs';
import { getMdData } from '../src/services/md.mjs';
import {
  SPINE_METRICS,
  planGroupFlow,
  migrateGroups,
  pagesFromWidth,
  realSpineWidth,
  widthFromPages,
} from '../src/shelf-layout.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dir = join(__dirname, '..', 'samples', 'bookshelf');

async function testPdf(file) {
  const info = await getPdfInfo(file);
  console.log('\n[PDF]', file);
  console.log('  pages:', info.pageCount);
  return info;
}

function testEpub(file) {
  const data = getEpubData(file);
  console.log('\n[EPUB]', file);
  console.log('  title:', data.title, '| author:', data.author, '| publisher:', data.publisher, '| flows:', data.flows ? data.flows.length : 0);
  console.log('  cover:', data.coverDataUrl ? data.coverDataUrl.slice(0, 30) + '...' : 'none');
  if (data.flows && data.flows[0]) {
    console.log('  flow[0] chapter:', data.flows[0].chapterTitle, '| text chars:', data.flows[0].text.length);
  }
  return data;
}

const pdf = await testPdf(join(dir, 'The Signal and the Noise.pdf'));
const epub = testEpub(join(dir, 'The Alchemist.epub'));

if (!pdf.pageCount) throw new Error('PDF page count missing');
if (!epub.pageCount) throw new Error('EPUB page count missing');
if (!epub.coverDataUrl) throw new Error('EPUB cover missing');

const txt = await getTxtData(join(dir, 'Sample Notes.txt'));
console.log('\n[TXT] flows:', txt.flows.length, '| chars:', txt.flows[0]?.text.length, '| title:', txt.title);
if (!txt.flows.length || !txt.flows[0].text.length) throw new Error('TXT text missing');

const mobi = await getMobiData(join(dir, 'Sample Mobi Book.mobi'));
console.log('\n[MOBI] title:', mobi.title, '| flows:', mobi.flows.length, '| chars:', mobi.flows[0]?.text.length);
if (!mobi.flows.length || !mobi.flows[0].text.length) throw new Error('MOBI text missing');
if (mobi.title !== 'Sample Mobi Book') throw new Error('MOBI title mismatch: ' + mobi.title);
if (!mobi.flows[0].text.includes('Chapter')) throw new Error('MOBI chapter text missing');

const md = await getMdData(join(dir, 'Sample Markdown Book.md'));
console.log(
  '\n[MD] title:', md.title, '| author:', md.author, '| flows:', md.flows.length,
  '| cover:', md.coverDataUrl ? 'yes' : 'no',
);
for (const [i, f] of md.flows.entries()) {
  console.log(`  flow[${i}] 章节="${f.chapterTitle}" chars=${f.text.length}`);
}
if (md.title !== 'Sample Markdown Book') throw new Error('MD title mismatch: ' + md.title);
if (md.flows.length !== 3) throw new Error('MD chapter split wrong: ' + md.flows.length);
if (md.flows[0].chapterTitle !== '第一章 起') throw new Error('MD first chapter title wrong');
if (!md.coverDataUrl) throw new Error('MD cover missing');
// 标记必须清理干净，且代码块内容要保留
const mdBody = md.flows.map((f) => f.text).join('\n');
if (/\*\*|~~/.test(mdBody)) throw new Error('MD inline markers not stripped');
if (!mdBody.includes('_snake_case_')) throw new Error('MD code block content lost');
if (!mdBody.includes('・列表项一')) throw new Error('MD list marker missing');

// ---------------------------------------------------------------------------
// 书架布局：真实宽度 + 架组流动（纯函数，不需要 Electron）
// ---------------------------------------------------------------------------
function testShelfLayout() {
  console.log('\n[LAYOUT] 真实宽度');
  const wMax = realSpineWidth({ spinePages: 20000 });
  const w1000 = realSpineWidth({ pageCount: 1000 });
  const wSmall = realSpineWidth({ pageCount: 5 });
  console.log('  上限(20000页)=', wMax, '| 1000页=', w1000, '| 5页=', wSmall, '| 一层真实宽度=', SPINE_METRICS.shelfWidth);
  if (wMax !== SPINE_METRICS.maxWidth) throw new Error('宽度上限应为 ' + SPINE_METRICS.maxWidth + '，实际 ' + wMax);
  if (w1000 !== 144) throw new Error('1000 页宽度应为 144，实际 ' + w1000);
  // 宽度必须随页数单调递增，且永远不超过一层书架的宽度
  let prev = 0;
  for (const pages of [1, 50, 200, 500, 1000, 3000, 20000]) {
    const w = realSpineWidth({ pageCount: pages });
    if (w < prev) throw new Error('宽度未随页数递增：' + pages);
    if (w > SPINE_METRICS.shelfWidth) throw new Error('宽度超过一层书架：' + w);
    prev = w;
  }
  // 页数 <-> 宽度 往返换算：宽度取整后 1px ≈ 7.9 页，所以按宽度容差判定
  const w432 = widthFromPages(432);
  const backW = widthFromPages(pagesFromWidth(w432));
  if (Math.abs(backW - w432) > 1) throw new Error('页数/宽度往返换算不一致：' + w432 + ' → ' + backW);

  console.log('[LAYOUT] 架组流动');
  const layers = [
    { id: 'L1', name: '书架一' },
    { id: 'L2', name: '书架一' },
  ];
  const spines = Array.from({ length: 10 }, (_, i) => ({ path: 'p' + i, spinePages: 3016 }));
  const plan = planGroupFlow(layers, spines);
  console.log(
    '  10 根最宽书脊 / 2 层：需新建', plan.extraLayers, '层；每层用量',
    plan.layerUse.map((v) => Math.round(v)).join(','),
  );
  if (plan.extraLayers !== 2) throw new Error('应新建 2 层，实际 ' + plan.extraLayers);
  for (const [i, used] of plan.layerUse.entries()) {
    if (used > SPINE_METRICS.shelfWidth) throw new Error('第 ' + i + ' 层超宽：' + used);
  }
  // 顺序必须保持：每层索引非递减
  let last = -1;
  for (const s of spines) {
    const idx = plan.layerIndex.get(s.path);
    if (idx < last) throw new Error('流动打乱了书脊顺序');
    last = idx;
  }
  // 真实宽度判断与页数无关的"缩放"：换成很小的书脊时，一层能装下，不该新建层
  const thin = Array.from({ length: 10 }, (_, i) => ({ path: 't' + i, pageCount: 2 }));
  const thinPlan = planGroupFlow(layers, thin);
  if (thinPlan.extraLayers !== 0) throw new Error('薄书脊不该新建层：' + thinPlan.extraLayers);
  // 单根书脊比整层还宽 → 允许压缩到整层宽度（唯一允许的压缩）
  const huge = realSpineWidth({ spinePages: 99999 }, { ...SPINE_METRICS, maxWidth: 99999 });
  if (huge !== SPINE_METRICS.shelfWidth) throw new Error('超宽书脊应压到整层宽度，实际 ' + huge);

  console.log('[LAYOUT] 同名层迁移为架组');
  const mig = migrateGroups(
    [{ id: 'L1', name: '书架一' }, { id: 'L2', name: '书架一' }, { id: 'L3', name: '书架二' }],
    [{ path: 'p0', layer: 'L1' }, { path: 'p1', layer: 'L3' }],
  );
  const g1 = mig.layerGroups.get('L1');
  const g2 = mig.layerGroups.get('L2');
  const g3 = mig.layerGroups.get('L3');
  console.log('  L1/L2 同组:', g1 === g2, '| L3 独立:', g3 !== g1, '| 书脊跟随:', mig.spineGroups.get('p0') === g1);
  if (g1 !== g2) throw new Error('同名层未归为同一架组');
  if (g3 === g1) throw new Error('不同名层不应同组');
  if (mig.spineGroups.get('p0') !== g1) throw new Error('书脊未跟随所在层入组');
}

testShelfLayout();

console.log('\nAll service tests passed.');
