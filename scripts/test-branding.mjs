import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {initializeAppIdentity} from '../src/app-identity.mjs';
import {productName} from '../renderer/js/product-name.mjs';

test('rebranding preserves the old library and explicitly isolated profiles',()=>{
  for(const explicit of [false,true]){
    const paths={appData:join(process.cwd(),'.smoke-profile-root'),userData:''};
    paths.userData=join(paths.appData,explicit?'isolated':'bookshelf');
    const before=paths.userData;let name='bookshelf';
    initializeAppIdentity({getName:()=>name,setName:value=>name=value,getPath:key=>paths[key],setPath:(key,value)=>paths[key]=value,commandLine:{hasSwitch:()=>false}});
    assert.equal(name,'书架');
    assert.equal(paths.userData,explicit?before:join(paths.appData,'bookshelf-lite'));
  }
  assert.equal(productName(false),'书架');assert.equal(productName(true),'书架 Plus');
});
