import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

// Exercise the original reader's own helper functions without loading its UI
// or changing the vendored source. The bundle/source equality test separately
// ensures these are the functions that ship to the reader.
const source=await readFile(new URL('../modules/bookshelf/renderer/pdf/entry.js',import.meta.url),'utf8');
const helpers=vm.runInNewContext(source.slice(source.indexOf('const REVERSE_BYTE'),source.indexOf('// 文本层：'))+';({repairLegacyText,pageHighRatio,LEGACY_PAGE_RATIO})',{TextDecoder});

test('isolated bullets, diacritics and Greek symbols cannot switch an English PDF page into Chinese text mode',()=>{
  const items=[{str:'The Encyclopedia of Insects provides a complete source of information about insect biology and related scientific research.'},{str:'●'},{str:'˘'},{str:'µ'},{str:'°'},{str:'é'}];
  assert.ok(helpers.pageHighRatio(items)<helpers.LEGACY_PAGE_RATIO);
  assert.equal(helpers.repairLegacyText('●'),'●');
  assert.equal(helpers.repairLegacyText('˘'),'˘');
  assert.equal(helpers.repairLegacyText('Encyclopedia of Insects'),'Encyclopedia of Insects');
});

test('legacy GBK bytes used by the Chinese Russell PDFs still recover Chinese text',()=>{
  const items=[{str:'Î÷·½ÕÜÑ§Ê·'},{str:'μÚÒ»ÕÂ'}];
  assert.ok(helpers.pageHighRatio(items)>=helpers.LEGACY_PAGE_RATIO);
  assert.equal(helpers.repairLegacyText(items[0].str),'西方哲学史');
  assert.equal(helpers.repairLegacyText(items[1].str),'第一章');
  assert.equal(helpers.repairLegacyText('西方哲学史'),'西方哲学史');
});
