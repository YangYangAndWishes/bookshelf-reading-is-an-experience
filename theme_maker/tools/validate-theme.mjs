import {readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {assertNew,writeReport,parseArgs,cli,ensure} from './lib/common.mjs';
import {validatePackage} from './lib/package.mjs';
import {runApplication} from './lib/launcher.mjs';
export async function validateTheme(file,reportFile){
  file=resolve(file);if(reportFile){ensure(resolve(reportFile)!==file,'报告不可覆盖输入');await assertNew(reportFile)}
  const report=await validatePackage(await readFile(file));await writeReport(reportFile,report);return report;
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))cli(async()=>{
  const usage='node tools/validate-theme.mjs <theme.zip> [--report <report.json>] [--app <App executable>]';
  const args=parseArgs(process.argv.slice(2),usage);if(args.help){console.log(usage);return}ensure(args.positional.length===1,usage);
  if(args.options.standalone)console.log(JSON.stringify(await validateTheme(args.positional[0],args.options.report),null,2));
  else await runApplication('validate',args.positional.map(value=>resolve(value)),args.options);
});
