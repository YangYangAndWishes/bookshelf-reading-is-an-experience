import test from 'node:test';
import assert from 'node:assert/strict';
import {edgeGeometry} from '../src/edge-geometry.mjs';
test('partial window uses its opposite edge, with a tenth of the entering dimension',()=>{
  const w={x:100,y:80,width:1000,height:800},d={x:0,y:0,width:1920,height:1080};
  const left=edgeGeometry(w,d,'left'),right=edgeGeometry(w,d,'right'),top=edgeGeometry(w,d,'top'),bottom=edgeGeometry(w,d,'bottom');
  assert.deepEqual(left.peek,{x:0,y:80,width:100,height:800});assert.equal(left.partial.x,-900);assert.equal(left.hidden.x,-1000);
  assert.deepEqual(right.peek,{x:1820,y:80,width:100,height:800});assert.equal(right.partial.x,1820);assert.equal(right.hidden.x,1920);
  assert.deepEqual(top.peek,{x:100,y:0,width:1000,height:80});assert.equal(top.partial.y,-720);assert.equal(top.hidden.y,-800);
  assert.deepEqual(bottom.peek,{x:100,y:1000,width:1000,height:80});assert.equal(bottom.partial.y,1000);assert.equal(bottom.hidden.y,1080);
});
test('preview stays inside the selected display, including negative monitor coordinates',()=>{
  const d={x:-1600,y:-200,width:1600,height:900};
  for(const side of ['left','right','top','bottom'])for(const w of [{x:-1800,y:-800,width:1400,height:800},{x:-40,y:600,width:2000,height:1200}]){
    const {peek}=edgeGeometry(w,d,side);assert.ok(peek.x>=d.x&&peek.y>=d.y&&peek.x+peek.width<=d.x+d.width&&peek.y+peek.height<=d.y+d.height);
  }
});
test('the full edge can trigger a preview without changing the original window bounds',()=>{
  const window={x:-1500,y:100,width:1000,height:600},display={x:-1920,y:-200,width:1920,height:1080};
  for(const [side,trigger] of [['left',{x:-1919,y:-199}],['right',{x:-1,y:879}],['top',{x:-1,y:-199}],['bottom',{x:-1919,y:879}]]){
    const layout=edgeGeometry(window,display,side,.1,trigger),p=layout.peek;
    assert.ok(trigger.x>=p.x&&trigger.x<p.x+p.width&&trigger.y>=p.y&&trigger.y<p.y+p.height);
    assert.ok(p.x>=display.x&&p.y>=display.y&&p.x+p.width<=0&&p.y+p.height<=880);
    assert.deepEqual(layout.window,window);
    assert.equal(side==='left'||side==='right'?p.width:p.height,side==='left'||side==='right'?100:60);
  }
});
