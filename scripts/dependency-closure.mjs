import assert from 'node:assert/strict';
import {posix} from 'node:path';

export function resolveDependency(parent,name,exists){
  assert.match(name,/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i);
  for(let directory=parent;;directory=posix.dirname(directory)){
    if(posix.basename(directory)!=='node_modules'){
      const candidate=posix.join(directory==='.'?'':directory,'node_modules',name);
      if(exists(candidate))return candidate;
    }
    if(!directory||directory==='.')return null;
  }
}
export function targetMatches(record,{platform,arch}){
  const matches=(rules,value)=>!rules||(!rules.includes('!'+value)&&(!rules.some(rule=>!rule.startsWith('!'))||rules.includes(value)));
  return matches(record.os,platform)&&matches(record.cpu,arch);
}
export function productionClosure(lock,target){
  assert.ok(['win32/x64','darwin/x64','darwin/arm64'].includes(target.platform+'/'+target.arch),'Unconfigured release target');
  const found=new Map();
  const visit=(parent,requirements,optional={})=>{
    for(const name of Object.keys({...requirements,...optional}).sort()){
      const location=resolveDependency(parent,name,path=>!!lock.packages[path]);
      assert.ok(location,'Production lock dependency missing: '+name);
      const record=lock.packages[location];
      assert.ok(!record.dev,'Production closure resolved a development dependency: '+location);
      if(!targetMatches(record,target)){assert.ok(Object.hasOwn(optional,name),'Required dependency cannot run on target: '+name);continue;}
      if(found.has(location))continue;
      found.set(location,{name,location,...record});
      visit(location,record.dependencies,record.optionalDependencies);
    }
  };
  visit('',lock.packages[''].dependencies,lock.packages[''].optionalDependencies);
  return [...found.values()];
}
export const runtimeFile=file=>!/(^|\/)(?:tests?|__tests__|examples?|docs?|\.bin|node_modules)(\/|$)/i.test(file)&&/\.(?:[cm]?js|json|node|wasm|bcmap|pfb|ttf|otf|woff2?|png|jpe?g|gif|webp|svg|css|html|icns|ico)$/i.test(file);
