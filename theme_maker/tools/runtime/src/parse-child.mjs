// This entry runs only in a disposable Node process, never in Electron main.
process.title='bookshelf-parser';
process.once('disconnect',()=>process.exit(0));
process.once('message',async task=>{
  try {
    const {executeParseTask}=await import('./parse-tasks.mjs');
    const value=await executeParseTask(task);
    process.send({ok:true,value});
  }catch(error){
    process.send({ok:false,error:{message:String(error?.message||error).slice(0,2048),code:error?.code||'PARSE_FAILED'}});
  }
});
