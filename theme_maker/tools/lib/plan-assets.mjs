import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {ROOT,readJSON,writeReport,parseArgs,ensure,cli} from './common.mjs';
import {generationRequirements} from './image-requirements.mjs';
export async function assetRequirements(){return generationRequirements((await readJSON(resolve(ROOT,'compatibility.json'))).resourcePolicy)}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))cli(async()=>{
  const usage='node tools/lib/plan-assets.mjs [--report <new-requirements.json>]';
  const args=parseArgs(process.argv.slice(2),usage);if(args.help){console.log(usage);return}
  ensure(!args.positional.length&&!args.options.app&&!args.options.standalone,usage);
  const requirements=await assetRequirements();await writeReport(args.options.report,requirements);console.log(JSON.stringify(requirements,null,2));
});
