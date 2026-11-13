import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {holdWindowForStartup,captureWindowFrame,capturePresentedFrame} from '../src/window-startup.mjs';

function window(){const w=new EventEmitter();w.calls=[];w.isDestroyed=()=>false;w.showInactive=()=>w.calls.push('show');w.focus=()=>w.calls.push('focus');return w}
test('initial native paint does not reveal before saved theme resources are ready',async()=>{
  const w=window(),gate=holdWindowForStartup(w);
  w.emit('ready-to-show');assert.deepEqual(w.calls,[]);assert.equal(gate.shown,false);
  gate.prepared();assert.equal(await gate.ready,true);assert.deepEqual(w.calls,['show','focus']);
  gate.prepared();assert.deepEqual(w.calls,['show','focus'],'reload must not reveal a side-hidden window');
});
test('theme ready before native paint still waits for the native first frame',async()=>{
  const w=window(),gate=holdWindowForStartup(w);
  gate.prepared();assert.deepEqual(w.calls,[]);w.emit('ready-to-show');
  assert.equal(await gate.ready,true);assert.deepEqual(w.calls,['show','focus']);
});
test('closing an unprepared window releases startup waiters without showing it',async()=>{
  const w=window(),gate=holdWindowForStartup(w);w.emit('closed');
  assert.equal(await gate.ready,false);assert.deepEqual(w.calls,[]);
});
test('startup capture retries a transient compositor error before returning a real frame',async()=>{
  let calls=0;const frame={prepared:true};
  const contents={isDestroyed:()=>false,capturePage:async()=>{if(++calls<3)throw Error('UnknownVizError');return frame;}};
  assert.equal(await captureWindowFrame(contents),frame);assert.equal(calls,3);
});
test('startup capture does not swallow permanent errors or mark destroyed pages as prepared',async()=>{
  let calls=0;
  await assert.rejects(captureWindowFrame({isDestroyed:()=>false,capturePage:async()=>{calls++;throw Error('denied')}}),/denied/);assert.equal(calls,1);
  await assert.rejects(captureWindowFrame({isDestroyed:()=>true,capturePage:async()=>{throw Error('UnknownVizError')}}),/UnknownVizError/);
});

test('capture retries preserve edge visibility options and stop after four transient failures',async()=>{
  const options={stayHidden:true};let calls=0;
  const contents={isDestroyed:()=>false,capturePage:async(...args)=>{
    assert.deepEqual(args,[undefined,options]);calls++;throw Error('UnknownVizError');
  }};
  await assert.rejects(captureWindowFrame(contents,undefined,options),/UnknownVizError/);
  assert.equal(calls,4);
});

test('a successful stale capture cannot prepare startup before renderer paint acknowledgement',async()=>{
  let acknowledge,captures=0;
  const contents={isDestroyed:()=>false,executeJavaScript:()=>new Promise(resolve=>acknowledge=resolve),capturePage:async()=>{
    captures++;if(captures===2)acknowledge();return {generation:captures};
  }};
  assert.deepEqual(await capturePresentedFrame(contents),{generation:3});
});

test('paint preparation propagates renderer failure instead of revealing a captured background',async()=>{
  const contents={isDestroyed:()=>false,executeJavaScript:()=>Promise.reject(Error('frame disposed')),capturePage:async()=>({})};
  await assert.rejects(capturePresentedFrame(contents),/frame disposed/);
});

test('paint preparation stops if captures never produce the required renderer frames',async()=>{
  let captures=0;
  const contents={isDestroyed:()=>false,executeJavaScript:()=>new Promise(()=>{}),capturePage:async()=>{captures++;return {}}};
  await assert.rejects(capturePresentedFrame(contents),/尚未完成首屏绘制/);assert.equal(captures,8);
});
