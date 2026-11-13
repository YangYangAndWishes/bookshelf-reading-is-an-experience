import test from 'node:test';
import assert from 'node:assert/strict';
import {supportSnapshot,validateRuntime} from './check-runtime.mjs';
const now=Date.parse('2026-10-28T00:00:00Z');
const releases=[
  {version:'46.0.0-alpha.2',date:'2026-10-26',chrome:'158.0.0.0',node:'24.22.1'},
  {version:'45.1.0',date:'2026-10-27',chrome:'156.0.8078.49',node:'24.22.1'},
  {version:'45.0.0',date:'2026-10-20',chrome:'156.0.8078.48',node:'24.22.0'},
  {version:'44.10.0',date:'2026-10-27',chrome:'152.0.7977.169',node:'24.22.1'},
  {version:'43.8.4',date:'2026-10-27',chrome:'150.0.7871.250',node:'24.22.1'},
  {version:'42.11.18',date:'2026-10-20',chrome:'148.0.7778.280',node:'24.19.0'},
];
const versions=()=>({declared:'45.1.0',locked:'45.1.0',installed:'45.1.0',binaryVersion:'45.1.0'});
test('runtime support excludes prereleases and future releases, selecting latest patch of three stable branches',()=>{
  const snapshot=supportSnapshot([...releases,{version:'46.0.0',date:'2027-01-05',chrome:'160.0.0.0',node:'24.22.1'}],now);
  assert.deepEqual(snapshot.supportedReleases.map(record=>record.latest),['45.1.0','44.10.0','43.8.4']);
  assert.equal(validateRuntime(versions(),snapshot,now).passed,true);
  assert.throws(()=>supportSnapshot(releases.slice(0,2),now));
});
test('runtime gate rejects ended branches, stale patches, and a prerelease or floating declaration',()=>{
  const snapshot=supportSnapshot(releases,now);
  for(const value of ['33.4.11','42.11.18','45.0.0','45.1.0-beta.1','^45.1.0']) {
    assert.throws(()=>validateRuntime(Object.fromEntries(['declared','locked','installed','binaryVersion'].map(key=>[key,value])),snapshot,now));
  }
});
test('runtime gate checks actual binary, installed package, lock and explicit builder override independently',()=>{
  const snapshot=supportSnapshot(releases,now);
  for(const field of ['locked','installed','binaryVersion','targetVersion'])assert.throws(()=>validateRuntime({...versions(),[field]:'33.4.11'},snapshot,now));
});
test('offline support metadata expires and cannot claim an unlimited validity or untrusted source',()=>{
  const snapshot=supportSnapshot(releases,now);
  assert.throws(()=>validateRuntime(versions(),snapshot,now+31*86400000),/过期/);
  assert.throws(()=>validateRuntime(versions(),{...snapshot,expiresAt:'2099-01-01T00:00:00Z'},now),/过期/);
  assert.throws(()=>validateRuntime(versions(),{...snapshot,source:'https://example.com/releases'},now));
});

test('approved project version allows a newer patch without masking the actual runtime or ended support',()=>{
  const policy={schemaVersion:1,mode:'approved-version',version:'45.0.0'};
  const snapshot=supportSnapshot(releases,now,policy.version);
  const pinned=Object.fromEntries(['declared','locked','installed','binaryVersion'].map(key=>[key,policy.version]));
  const result=validateRuntime(pinned,snapshot,now,policy);
  assert.equal(result.passed,true);assert.equal(result.latestAvailable,'45.1.0');assert.equal(result.updateAvailable,true);
  assert.equal(result.chrome,'156.0.8078.48');assert.equal(result.node,'24.22.0');
  for(const field of ['locked','installed','binaryVersion','targetVersion'])assert.throws(()=>validateRuntime({...pinned,[field]:'45.1.0'},snapshot,now,policy));
  assert.throws(()=>validateRuntime(versions(),snapshot,now,policy),/批准/);
  assert.throws(()=>validateRuntime(pinned,supportSnapshot(releases,now),now,policy),/清单/);
  assert.throws(()=>validateRuntime(pinned,snapshot,now,{...policy,mode:'skip'}),/策略模式/);
  const ended='42.11.18';
  assert.throws(()=>validateRuntime(Object.fromEntries(['declared','locked','installed','binaryVersion'].map(key=>[key,ended])),supportSnapshot(releases,now,ended),now,{...policy,version:ended}),/支持/);
});
