import {executeParseTask} from '../../src/parse-tasks.mjs';
process.once('disconnect',()=>process.exit(0));
process.once('message',async task=>{
  if(task.file?.endsWith('02-blocked.txt')||task.data==='timeout-fixture'||(task.kind==='theme-archive'&&task.bytes.toString()==='timeout-fixture')){while(true){} }
  if(task.file?.endsWith('crashed.txt')){process.exit(23);return;}
  try{process.send({ok:true,value:await executeParseTask(task)});}
  catch(error){process.send({ok:false,error:{message:error.message,code:error.code||'PARSE_FAILED'}});}
});
