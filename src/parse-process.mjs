import {fork} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {EventEmitter} from 'node:events';
import {PROCESS_TIMEOUT_MS,validateProcessTimeout,processTimeoutError} from './process-deadline.mjs';

const workerFile=fileURLToPath(new URL('./parse-child.mjs',import.meta.url));
export function parseAbort(message='解析已取消') {
  return Object.assign(new Error(message),{name:'AbortError',code:'PARSE_CANCELLED'});
}

// Process isolation also covers native decoder failures. No parser is loaded
// into this module/the host process. Each completed job releases its process.
export class ParseProcessQueue extends EventEmitter {
  constructor({concurrency=1,worker=workerFile,timeoutMs=PROCESS_TIMEOUT_MS}={}) {
    super();
    if(!Number.isInteger(concurrency)||concurrency<1)throw Error('解析并发设置无效');
    this.concurrency=concurrency;this.worker=worker;this.timeoutMs=validateProcessTimeout(timeoutMs);this.queue=[];this.active=new Set();this.closed=false;
  }
  get stats(){return {active:this.active.size,queued:this.queue.length,pids:[...this.active].map(job=>job.child?.pid).filter(Boolean)};}
  run(task,{signal,timeoutMs=this.timeoutMs,maxOldSpaceMb}={}) {
    if(this.closed)return Promise.reject(parseAbort('解析服务已关闭'));
    if(signal?.aborted)return Promise.reject(parseAbort());
    try{validateProcessTimeout(timeoutMs);}catch(error){return Promise.reject(error);}
    if(maxOldSpaceMb!==undefined&&(!Number.isInteger(maxOldSpaceMb)||maxOldSpaceMb<16))return Promise.reject(Error('解析内存设置无效'));
    return new Promise((resolve,reject)=>{
      const job={task,signal,timeoutMs,maxOldSpaceMb,resolve,reject};
      job.abort=()=>this.stop(job,parseAbort());
      signal?.addEventListener('abort',job.abort,{once:true});
      this.queue.push(job);this.drain();
    });
  }
  stop(job,error) {
    if(job.settled)return;
    clearTimeout(job.timer);
    job.failure||=error;
    if(job.child){job.child.kill('SIGKILL');return;}
    const index=this.queue.indexOf(job);if(index>=0)this.queue.splice(index,1);
    this.finish(job);
  }
  finish(job) {
    if(job.settled)return;
    job.settled=true;clearTimeout(job.timer);job.signal?.removeEventListener('abort',job.abort);
    this.active.delete(job);
    if(job.failure){job.reject(job.failure);if(job.failure.code!=='PARSE_CANCELLED')this.emit('failure',job.failure,job.task);}
    else job.resolve(job.value);
    this.drain();
  }
  drain() {
    while(!this.closed&&!this.cancelling&&this.active.size<this.concurrency&&this.queue.length){
      const job=this.queue.shift();this.active.add(job);this.start(job);
    }
  }
  start(job) {
    const execArgv=job.maxOldSpaceMb===undefined?[]:[`--max-old-space-size=${job.maxOldSpaceMb}`];
    const env={...process.env,ELECTRON_RUN_AS_NODE:'1'};
    // Do not inherit an inspector port or application-injected Node options.
    delete env.NODE_OPTIONS;
    let child;
    try {child=fork(this.worker,[],{execArgv,env,serialization:'advanced',windowsHide:true,stdio:['ignore','ignore','pipe','ipc']});}
    catch(error){job.failure=error;this.finish(job);return;}
    job.child=child;let diagnostic='';
    child.stderr.on('data',bytes=>{diagnostic=(diagnostic+bytes.toString()).slice(-4096);});
    child.once('message',message=>{
      if(job.failure)return;
      clearTimeout(job.timer);
      if(message?.ok===true){job.value=message.value;job.received=true;}
      else job.failure=Object.assign(new Error(message?.error?.message||'解析任务失败'),{code:message?.error?.code||'PARSE_FAILED'});
      child.kill('SIGKILL');
    });
    child.once('error',error=>{job.failure||=error;});
    child.once('close',(code,signal)=>{
      if(!job.received&&!job.failure)job.failure=Object.assign(new Error('解析进程异常退出，源文件未修改'),{code:'PARSE_PROCESS_EXIT',exitCode:code,signal,diagnostic});
      this.finish(job);
    });
    // Queue wait is not charged against the operation's processing time.
    job.timer=setTimeout(()=>this.stop(job,processTimeoutError()),job.timeoutMs);
    child.send(job.task,error=>{if(error){job.failure||=error;child.kill('SIGKILL');}});
  }
  async cancelAll() {
    this.cancelling=true;
    const active=[...this.active];
    for(const job of [...this.queue,...active])this.stop(job,parseAbort());
    await Promise.all(active.map(job=>job.settled?null:new Promise(resolve=>job.child.once('close',resolve))));
    this.cancelling=false;this.drain();
  }
  async close(){this.closed=true;await this.cancelAll();}
}

export const parseProcesses=new ParseProcessQueue();
