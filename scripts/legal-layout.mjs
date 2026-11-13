// Organize notices without editing or dropping any original material.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';

export const legalHash=bytes=>createHash('sha256').update(bytes).digest('hex');
export function legalPath(file) {
  assert.ok(typeof file==='string'&&file&&!file.includes('\\')&&!file.includes(':')&&!file.startsWith('/')&&!file.split('/').some(part=>!part||part==='.'||part==='..'),'Invalid legal material path');
  return file;
}
function destination(file) {
  legalPath(file);
  if(['LICENSE','THIRD_PARTY_NOTICES.md'].includes(file)||/^(electron|ffmpeg)\//.test(file))return file;
  if(!file.includes('/')&&file.endsWith('.json'))return 'reference/'+file;
  // Preserve official HTML documents as directly readable original files.
  if(/\.html?$/i.test(file))return 'notices/original-html/'+file;
  if(file.startsWith('native-evidence/'))return 'reference/build-evidence.txt';
  if(file.startsWith('npm/pdfjs-dist@')||file.startsWith('pdf-codecs/'))return 'notices/pdf.txt';
  if(/^(npm|embedded)\//.test(file))return 'notices/javascript.txt';
  if(file.startsWith('native-components/rust-crates/'))return 'notices/rust-crates.txt';
  if(/^native-components\/(rust-runtime|emscripten)\//.test(file))return 'notices/runtime.txt';
  if(file.startsWith('native/')||/^native-components\/skia(?:-internal)?\//.test(file))return 'notices/skia.txt';
  throw Error('Unclassified legal material: '+file);
}

export function organizeLegalMaterials(inputs) {
  const physical=new Map(),materials={},groups=new Map();
  for(const [name,value] of [...inputs].sort(([a],[b])=>a.localeCompare(b,'en'))) {
    const bytes=Buffer.from(value),file=destination(name),sha256=legalHash(bytes);
    if(!file.endsWith('.txt')||file===name) {
      assert.ok(!physical.has(file),'Conflicting original notice: '+file);
      physical.set(file,bytes);materials[name]={file,offset:0,bytes:bytes.length,sha256};
    } else {
      if(!groups.has(file))groups.set(file,new Map());
      const group=groups.get(file);
      if(!group.has(sha256))group.set(sha256,{bytes,names:[]});
      group.get(sha256).names.push(name);
    }
  }
  for(const [file,sections] of groups) {
    const chunks=[Buffer.from('Third-party materials — original text collection\n第三方材料原文汇编\n\nEach section retains the complete original bytes. Identical texts share one section; all source names are listed. Component versions, sources and byte-level mappings are recorded in manifest.json and reference/.\n每节完整保留原文；仅完全相同的文本合并，共用该文本的来源全部列出。原有许可及版权要求保持不变。\n')];
    let offset=chunks[0].length;
    for(const [sha256,section] of sections) {
      const header=Buffer.from('\n\n'+'='.repeat(72)+'\nOriginal materials / 原材料：\n'+section.names.map(name=>'  '+name).join('\n')+'\nSHA256: '+sha256+'\n'+'-'.repeat(72)+'\n');
      chunks.push(header);offset+=header.length;
      for(const name of section.names)materials[name]={file,offset,bytes:section.bytes.length,sha256};
      chunks.push(section.bytes);offset+=section.bytes.length;
      chunks.push(Buffer.from('\n'));offset++;
    }
    physical.set(file,Buffer.concat(chunks));
  }
  const html=[...physical.keys()].filter(file=>file.startsWith('notices/original-html/')).sort();
  physical.set('README.md',Buffer.from(`# 许可材料索引\n\n本目录随书架源码及安装包提供。项目自有代码采用 [MIT](LICENSE)；第三方材料保持原有许可。组件用途与适用说明见 [第三方许可说明](THIRD_PARTY_NOTICES.md)。\n\n| 分类 | 材料 |\n| --- | --- |\n| JavaScript 依赖与编辑器界面 | [原文汇编](notices/javascript.txt) |\n| PDF.js、字符映射、字体和解码器 | [原文汇编](notices/pdf.txt) |\n| Canvas / Skia 图像及文字组件 | [原文汇编](notices/skia.txt) |\n| Rust 组件 | [原文汇编](notices/rust-crates.txt) |\n| Rust / Emscripten 运行库 | [原文汇编](notices/runtime.txt) |\n| Electron / Chromium | [Electron 原许可](electron/LICENSE)、[官方第三方许可汇总](electron/LICENSES.chromium.html) |\n| FFmpeg | [源码、构建及替换说明](ffmpeg/README.md)、[LGPL](ffmpeg/COPYING.LGPLv2.1) |\n\n官方 HTML 原件保持原格式：\n\n${html.map(file=>'- ['+file.split('/').slice(-2).join('/')+']('+file+')').join('\n')}\n\n## 来源与维护\n\n[manifest.json](manifest.json) 将每份原材料对应到合并后的文件和完整原文，并保存摘要。合并只复用字节完全相同的文本，保留全部组件及作者对应关系；不会把不同作者的 MIT 声明合成一个通用 MIT 授权。\n\n版本、来源和构建资料集中在 reference/；原始维护输入位于源码 scripts/license-inputs/。运行 npm run update:licenses 重新生成，运行 npm run check:licenses 验证原文覆盖、完整性与版本对应。正常打包不会自动更新许可基线。\n`));
  return {physical,materials};
}

export async function readLegalMaterial(root,name,manifest) {
  manifest ||= JSON.parse(await readFile(join(root,'legal/manifest.json'),'utf8'));
  const item=manifest.materials?.[legalPath(name)];
  assert.ok(item,'Missing original legal material: '+name);
  assert.ok(manifest.files[legalPath(item.file)],'Untracked legal collection: '+item.file);
  const file=await readFile(join(root,'legal',item.file));
  assert.ok(Number.isSafeInteger(item.offset)&&item.offset>=0&&Number.isSafeInteger(item.bytes)&&item.bytes>=0&&item.offset+item.bytes<=file.length,'Invalid legal material bounds: '+name);
  const bytes=file.subarray(item.offset,item.offset+item.bytes);
  assert.equal(legalHash(bytes),item.sha256,'Original legal material changed: '+name);
  return bytes;
}
