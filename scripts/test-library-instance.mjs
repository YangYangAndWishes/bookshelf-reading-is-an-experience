import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {claimLibraryInstance} from '../src/library-instance.mjs';
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
const application=owned=>Object.assign(new EventEmitter(),{requestSingleInstanceLock:()=>owned});

test('a losing instance never registers activation or shutdown work',()=>{
  const app=application(false),instance=claimLibraryInstance(app,{activate:()=>assert.fail('loser activated')});
  assert.equal(instance.owned,false);assert.equal(app.listenerCount('second-instance'),0);assert.equal(app.listenerCount('before-quit'),0);
});
test('second launch during startup waits for the prepared window and coalesces requests',async()=>{
  const app=application(true);let activations=0;
  const instance=claimLibraryInstance(app,{activate:()=>{activations++;}});
  app.emit('second-instance');app.emit('second-instance');await instance.idle;assert.equal(activations,0);
  instance.ready();await instance.idle;assert.equal(activations,1);
  app.emit('second-instance');await instance.idle;assert.equal(activations,2);
  instance.requestActivation();await instance.idle;assert.equal(activations,3,'OS activation follows the same gate');
});
test('activation is serialized and a later request is not lost while restoring a hidden window',async()=>{
  const app=application(true),gate=deferred();let calls=0,active=0,peak=0;
  const instance=claimLibraryInstance(app,{activate:async()=>{calls++;active++;peak=Math.max(peak,active);if(calls===1)await gate.promise;active--;}});
  instance.ready();app.emit('second-instance');const first=instance.idle;
  await Promise.resolve();app.emit('second-instance');app.emit('second-instance');gate.resolve();
  await first;await instance.idle;assert.equal(calls,2);assert.equal(peak,1);
});
test('activation failure does not poison future launches; quitting keeps the native lock until process exit',async()=>{
  const app=application(true),errors=[];let calls=0,released=false;
  app.releaseSingleInstanceLock=()=>{released=true;};
  const instance=claimLibraryInstance(app,{activate:()=>{if(++calls===1)throw Error('restore failed');},onError:error=>errors.push(error.message)});
  instance.ready();app.emit('second-instance');await instance.idle;
  app.emit('second-instance');await instance.idle;assert.equal(calls,2);assert.deepEqual(errors,['restore failed']);
  app.emit('before-quit');app.emit('second-instance');instance.requestActivation();instance.ready();await instance.idle;
  assert.equal(calls,2);assert.equal(released,false);
});
test('quitting during first startup discards a pending activation',async()=>{
  const app=application(true);let calls=0;
  const instance=claimLibraryInstance(app,{activate:()=>{calls++;}});
  app.emit('second-instance');app.emit('before-quit');instance.ready();await instance.idle;assert.equal(calls,0);
});
