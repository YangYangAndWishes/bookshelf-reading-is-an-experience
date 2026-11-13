import test from 'node:test';
import assert from 'node:assert/strict';
import {deserializeDoc,prepareProject} from '../modules/bookspine-maker/out/renderer/assets/project-document.mjs';
import {project} from './fixtures/spine-project.mjs';
test('editor version 1 preserves every supported layer and serialized field',()=>{
  const p=project();assert.deepEqual(deserializeDoc(JSON.stringify(p)),p.doc);
});
test('project schema rejects malformed structures and unsupported versions before decoding',()=>{
  const edits=[p=>p.version=2,p=>delete p.version,p=>p.doc=null,p=>p.doc.width=-1,p=>p.doc.width=1.5,p=>{p.doc.width=1e12;p.doc.height=1e12;},p=>p.doc.layers={},p=>p.doc.background.kind='unknown',p=>p.doc.layers[0].kind='unknown',p=>p.doc.layers[1].id=p.doc.layers[0].id,p=>p.doc.layers[0].visible=1,p=>p.doc.layers[0].x=1e309,p=>p.doc.layers[0].w=0,p=>p.doc.layers[0].opacity=2,p=>p.doc.layers[3].text={},p=>p.doc.layers[3].align='invalid',p=>p.doc.layers[3].fontSize=-3,p=>p.doc.layers[4].src='file:///secret.png',p=>p.doc.layers[4].src='https://example.com/a.png',p=>p.doc.layers[4].src='data:image/png;base64,!!==',p=>p.doc.layers[4].fit='unknown'];
  for(const edit of edits){const p=project();edit(p);assert.throws(()=>deserializeDoc(JSON.stringify(p)),Error,String(edit));}
});
test('valid larger dimensions, long text and many layers have no new policy cap',()=>{
  const p=project();p.doc.width=16000;p.doc.height=16000;p.doc.layers[3].text='正文'.repeat(100000);
  p.doc.layers.push(...Array.from({length:10001},(_,i)=>({...p.doc.layers[0],id:'extra'+i})));
  assert.deepEqual(deserializeDoc(JSON.stringify(p)),p.doc);
});
test('decode failures do not publish a draft or allocate a drawing canvas',async()=>{
  let allocated=false;await assert.rejects(prepareProject(JSON.stringify(project()),{validColor:()=>true,loadImage:async()=>{throw Error('decode rejected');},createCanvas:()=>{allocated=true;},drawDocument:()=>{}}),/decode rejected/);assert.equal(allocated,false);
});
test('unsupported colors and actual canvas failures reject without publishing',async()=>{
  const text=JSON.stringify(project());await assert.rejects(prepareProject(text,{validColor:()=>false}),/背景颜色/);
  const canvas={width:0,height:0,getContext:()=>null};await assert.rejects(prepareProject(text,{validColor:()=>true,loadImage:async()=>({naturalWidth:1,naturalHeight:1}),createCanvas:()=>canvas}),/画布/);assert.equal(canvas.width,1);assert.equal(canvas.height,1);
});
