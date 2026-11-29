import {resolve,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadRuntime,withWorkspace,assertNew,writeNew,writeReport,parseArgs,cli,ensure} from './lib/common.mjs';
import {prepareSource} from './lib/source.mjs';
import {validatePackage} from './lib/package.mjs';
import {runApplication} from './lib/launcher.mjs';
export async function buildTheme(sourceFile,outputFile,reportFile){
  sourceFile=resolve(sourceFile);outputFile=resolve(outputFile);
  ensure(!reportFile||![sourceFile,outputFile].includes(resolve(reportFile)),'报告必须使用独立新文件名');
  await assertNew(outputFile);if(reportFile)await assertNew(reportFile);
  const prepared=await prepareSource(sourceFile);const {ThemeStore}=await loadRuntime();
  const titleDocument=prepared.source.authoringVersion===2?outputFile.replace(/\.zip$/i,'')+'-默认书名.md':null;
  if(titleDocument){ensure(![sourceFile,outputFile,reportFile&&resolve(reportFile)].includes(titleDocument),'书名文档必须使用独立文件名');await assertNew(titleDocument);}
  const bytes=await withWorkspace(async work=>{const store=new ThemeStore(join(work,'build'));const view=await store.save(prepared.native,true);return store.export(view.id)});
  const report={...await validatePackage(bytes),sourceAssets:prepared.assets,warnings:prepared.warnings,suspensionReview:prepared.suspensionReview};
  const saved=new Map(report.dimensionAudit.map(item=>[item.label,item.sourceSize]));
  report.dimensionAudit=prepared.dimensionAudit.map(item=>{
    const actual=saved.get(item.label),expected=item.expectedSavedSize;
    ensure(actual&&actual[1]===expected[1]&&(item.allowHorizontalTrim?actual[0]<=expected[0]:actual[0]===expected[0]),item.label+' 保存尺寸偏离预算，可能发生额外降采样');
    return{...item,savedSize:actual};
  });
  if(titleDocument){
    const escape=text=>text.replaceAll('|','\\|').replace(/[\r\n]+/g,' ');
    const rows=prepared.source.spines.map((r,i)=>`| B${String(i+1).padStart(2,'0')} | ${escape(r.placeholderTitle.trim())} |`);
    report.defaultTitleDocument=titleDocument;
    await writeNew(titleDocument,`# 默认假书脊书名\n\n${escape(prepared.source.name)} · 完整默认库由 B 样式绑定，与当前装饰物绘制数量无关。渲染样式与渲染书名分别编辑，局部文字不改写此默认库。\n\n| 样式 | 默认书名 |\n|---|---|\n${rows.join('\n')}\n`);
  }
  await writeNew(outputFile,bytes);await writeReport(reportFile,report);return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))cli(async()=>{
  const usage='node tools/build-theme.mjs <source.json> <output.zip> [--report <report.json>] [--app <App executable>]';
  const args=parseArgs(process.argv.slice(2),usage);if(args.help){console.log(usage);return}ensure(args.positional.length===2,usage);
  if(args.options.standalone)console.log(JSON.stringify(await buildTheme(...args.positional,args.options.report),null,2));
  else await runApplication('build',args.positional.map(value=>resolve(value)),args.options);
});
