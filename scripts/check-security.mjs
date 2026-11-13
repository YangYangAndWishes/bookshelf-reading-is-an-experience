import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {resolve} from 'node:path';

// Audit all locked dependencies, including development tools. Network errors
// are failures, not a clean security result. Never modify a lockfile here.
export async function checkSecurity() {
  if(!process.env.npm_execpath)throw Error('Run the security gate through npm');
  const root=fileURLToPath(new URL('..',import.meta.url)),results=[];
  for(const directory of ['.','modules/bookspine-maker','theme_maker']) {
    const child=spawn(process.execPath,[process.env.npm_execpath,'audit','--json','--audit-level=low'],{cwd:resolve(root,directory),windowsHide:true,stdio:['ignore','pipe','pipe']});
    let output='',diagnostic='';
    child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>diagnostic+=chunk);
    const timer=setTimeout(()=>child.kill(),60000);
    let code;
    try{code=await new Promise((yes,no)=>{child.once('error',no);child.once('close',yes);});}
    finally{clearTimeout(timer);}
    let audit;try{audit=JSON.parse(output);}catch{throw Error('Dependency audit unavailable: '+directory+' '+diagnostic);}
    const counts=audit.metadata?.vulnerabilities;
    if(code!==0||audit.error||!counts||counts.total!==0)throw Error('Dependency security gate failed: '+directory+' '+JSON.stringify(audit.error||{counts,packages:Object.keys(audit.vulnerabilities||{})}));
    results.push({directory,vulnerabilities:counts,dependencies:audit.metadata.dependencies});
  }
  console.log(JSON.stringify({passed:true,verifiedAt:new Date().toISOString(),source:'npm registry audit',projects:results}));
  return results;
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))await checkSecurity();
