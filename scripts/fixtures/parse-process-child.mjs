process.once('message',async task=>{
  if(task.kind==='block'){while(true){} }
  if(task.kind==='crash'){process.exit(23);return;}
  if(task.kind==='delay')await new Promise(resolve=>setTimeout(resolve,task.ms));
  process.send({ok:true,value:{pid:process.pid,value:task.value,bytes:Buffer.from([1,2,3])}});
});
