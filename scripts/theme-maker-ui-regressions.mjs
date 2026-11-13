import assert from 'node:assert/strict';
import {app,dialog,shell} from 'electron';
import {join} from 'node:path';
import {readFile,access,mkdir,writeFile} from 'node:fs/promises';

export async function runThemeMakerUiRegressions(win){
  const js=code=>win.webContents.executeJavaScript(code);
  const before=await js('(async()=>JSON.stringify(await window.bookshelf.restore()))()');
  const originalDialog=dialog.showOpenDialog,originalOpen=shell.openPath;
  const destination=join(app.getPath('userData'),'toolkit-export');
  let cancel=true,calls=0,opened,fail=false;
  try{
    dialog.showOpenDialog=async(_win,options)=>{
      calls++;assert.ok(options.properties.includes('openDirectory'));
      if(fail)throw Error('测试导出失败');
      return {canceled:cancel,filePaths:cancel?[]:[destination]};
    };
    shell.openPath=async directory=>{opened=directory;return ''};
    const clickExport=async()=>{
      await js(`document.getElementById('theme-maker-export').click()`);
      for(let i=0;i<200;i++){
        if(await js(`!document.getElementById('theme-maker-export').disabled`))return;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      throw Error('Export menu did not finish');
    };
    const open=()=>js(`document.getElementById('btn-export-theme-maker').click()`);
    await open();assert.equal(calls,0,'Opening guidance must not open the folder picker');
    const details=await js(`(()=>{
      const $=id=>document.getElementById(id),overlay=$('theme-maker-dialog'),panel=overlay.querySelector('.settings-panel'),buttons=[...panel.querySelectorAll('button')],rect=panel.getBoundingClientRect(),bounds=buttons.map(button=>button.getBoundingClientRect());
      return {entry:$('btn-export-theme-maker').textContent,title:$('theme-maker-dialog-title').textContent,description:$('theme-maker-dialog-description').textContent,buttons:buttons.map(button=>button.textContent),visible:!overlay.classList.contains('hidden'),centered:Math.abs((bounds[0].left+bounds[1].right)/2-(rect.left+rect.width/2))<1,sameRow:Math.abs(bounds[0].top-bounds[1].top)<1,focused:document.activeElement===$('theme-maker-export')};
    })()`);
    assert.deepEqual(details,{entry:'使用AI制作主题包',title:'导出工具包',description:'请将工具包导出到你的工作目录，并在AI Agent中打开。和你的AI Agent对话以开始制作，推荐使用Codex，并提供数张参考图片。',buttons:['导出','关闭'],visible:true,centered:true,sameRow:true,focused:true});
    await js('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await mkdir(new URL('../.smoke-artifacts/',import.meta.url),{recursive:true});
    await writeFile(new URL('../.smoke-artifacts/theme-maker-dialog.png',import.meta.url),(await win.webContents.capturePage()).toPNG());
    await js(`document.getElementById('theme-maker-close').click()`);assert.equal(calls,0);
    assert.equal(await js(`document.getElementById('theme-maker-dialog').classList.contains('hidden')`),true);
    await open();await clickExport();assert.equal(calls,1);assert.equal(opened,undefined);
    await assert.rejects(access(destination));
    assert.equal(await js(`document.getElementById('theme-maker-dialog').classList.contains('hidden')`),false,'Cancel picker should return to guidance');
    cancel=false;await clickExport();assert.equal(calls,2);assert.equal(opened,join(destination,'theme_maker'));
    const compatibility=JSON.parse(await readFile(join(opened,'compatibility.json'),'utf8'));assert.equal(compatibility.commandApiVersion,1);
    assert.ok(JSON.parse(await readFile(join(opened,'app-command.json'),'utf8')).executable);
    fail=true;await clickExport();assert.equal(calls,3);
    assert.ok(await js(`document.querySelector('#theme-maker-dialog [role=status]').textContent.includes('测试导出失败')`));
    await js(`document.getElementById('theme-maker-dialog').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    assert.equal(await js(`document.getElementById('theme-maker-dialog').classList.contains('hidden')`),true);
    await open();assert.equal(await js(`document.querySelector('#theme-maker-dialog [role=status]').hidden`),true);
    await js(`document.getElementById('theme-maker-close').click()`);
    assert.equal(await js('(async()=>JSON.stringify(await window.bookshelf.restore()))()'),before);
    return {guidanceFirst:true,exactCopy:true,centeredActions:true,closeWithoutExport:true,menuExport:true,cancel:true,errorRetry:true,escape:true,isolated:true};
  }finally{await js(`document.getElementById('theme-maker-close')?.click()`);dialog.showOpenDialog=originalDialog;shell.openPath=originalOpen}
}
