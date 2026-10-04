'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {verify,verifyWorking,validate,validPath,explicitPaths,bindExplicitPaths,frozenDigest,INPUTS,SERVICES,BASE,summary}=require('./round7-source-freeze.cjs');
const TARGET='a'.repeat(40),BLOB='b'.repeat(40);
function fixture(){
 const make=path=>({path,bytes:24,sha256:'c'.repeat(64),gitBlob:BLOB});
 const value={version:1,round:7,baseSha:BASE,count:3,entries:['restaurant-os/apps/menu/src/App.tsx','restaurant-os/apps/web/src/App.tsx','restaurant-os/services/api/prisma/schema.prisma'].map(make),dependencyInputs:INPUTS.map(make),schema:{migrationCount:293,migrationHead:'20261001010000_loyalty_teaser_presentation',schemaFingerprint:'sha256:0123456789abcdef'},watchPatterns:{services:SERVICES.map(role=>({role,matches:['reviewed/source'],matchedCount:1,autoDeployExpectedFromChangedPaths:true}))}};
 value.snapshotDigest=frozenDigest(value);
 const state={value,calls:[],changed:value.entries.map(r=>r.path),blob:BLOB,current:null};
 state.options={snapshot:value,git:async args=>{state.calls.push(args);return args[0]==='diff'?state.changed.join('\n'):state.blob;},readEntry:async path=>state.current??[...value.entries,...value.dependencyInputs].find(row=>row.path===path)};
 return state;
}
test('final scope must be round7, preserve original base, match all seven and pin293',()=>{
 for(const mutate of [v=>v.round=3,v=>v.baseSha=TARGET,v=>v.schema.migrationCount=292,v=>v.schema.migrationHead='20261001005000_customer_persistent_identity',v=>v.watchPatterns.services.pop(),v=>v.watchPatterns.services[2].matchedCount=0,v=>v.dependencyInputs.pop()]){
  const s=fixture();mutate(s.value);s.value.snapshotDigest=frozenDigest(s.value);assert.throws(()=>validate(s.value));
 }
});
test('historical/unexpected files, digest tampering and duplicate paths fail closed',async()=>{
 const s=fixture();s.changed.push('restaurant-os/historical-artifact.txt');await assert.rejects(verify(TARGET,s.options),/MERGED_SOURCE_SCOPE_CHANGED/);
 const t=fixture();t.value.entries[0].bytes++;assert.throws(()=>validate(t.value),/SOURCE_FREEZE_DIGEST_MISMATCH/);
 const u=fixture();u.value.entries.push({...u.value.entries[0]});u.value.count++;u.value.snapshotDigest=frozenDigest(u.value);assert.throws(()=>validate(u.value),/SOURCE_FREEZE_DUPLICATE_PATH/);
});
test('every reviewed source and deployment input must match working bytes AND target Git blob',async()=>{
 const s=fixture();const result=await verify(TARGET,s.options);assert.equal(result.count,3);assert.equal(s.calls.filter(args=>args[0]==='rev-parse').length,3+INPUTS.length);
 for(const mutation of [{sha256:'e'.repeat(64)},{bytes:25},{gitBlob:'d'.repeat(40)}]){
  const t=fixture();t.current={...t.value.entries[0],...mutation};await assert.rejects(verify(TARGET,t.options),/FROZEN_SOURCE_BYTES_CHANGED/);
 }
 const t=fixture();t.blob='d'.repeat(40);await assert.rejects(verify(TARGET,t.options),/TARGET_SOURCE_BLOB_CHANGED/);
});
test('traversal, environment files, backslashes and absolute paths are outside review scope',()=>{
 for(const path of ['../secret','C:/secret','restaurant-os/../secret','restaurant-os/.env.production','restaurant-os/apps\\file.ts','restaurant-os//file.ts','other/file.ts'])assert.equal(validPath(path),false);
 assert.equal(validPath('restaurant-os/apps/menu/public/assets/club.png'),true);
});
test('missing snapshot defaults to pending, never a stale round4 watch-matrix claim',()=>{
 const value=summary();assert.ok(['PENDING_FINAL_SOURCE_FREEZE','FROZEN'].includes(value.status));
 if(value.status==='PENDING_FINAL_SOURCE_FREEZE'){assert.equal(value.count,null);assert.equal(value.allSevenMatched,false);}
});
test('before merge, reviewed working tree excludes historical untracked files and detects new tracked drift',async()=>{
 const s=fixture();s.options.git=async args=>args[0]==='diff'?s.changed.slice(0,2).join('\n'):[s.changed[2],'auditoria/historical-evidence.png'].join('\n');
 assert.equal((await verifyWorking(s.options)).count,3);
 s.changed.push('restaurant-os/unreviewed.ts');s.options.git=async args=>args[0]==='diff'?s.changed.join('\n'):'';
 await assert.rejects(verifyWorking(s.options),/CURRENT_SOURCE_SCOPE_CHANGED/);
});
test('root supplies an exact final scope; preparation cannot infer a count or approve unrelated tracked files',()=>{
 const expected=['restaurant-os/apps/menu/src/screens/PasswordLogin.tsx','restaurant-os/deploy/railway/RELEASE_TRIGGER.md'];
 const manifest={baseSha:BASE,newFiles:[],expectedPaths:expected};
 assert.deepEqual(explicitPaths(manifest),[...expected].sort());
 assert.doesNotThrow(()=>bindExplicitPaths(expected,[...expected].reverse()));
 assert.throws(()=>bindExplicitPaths(expected,[...expected,'restaurant-os/unreviewed.ts']),/SOURCE_DIFF_OUTSIDE_EXPLICIT_REVIEW_SCOPE/);
 assert.throws(()=>bindExplicitPaths(expected,expected.slice(1)),/SOURCE_DIFF_OUTSIDE_EXPLICIT_REVIEW_SCOPE/);
 for(const change of [v=>delete v.expectedPaths,v=>v.expectedPaths=[],v=>v.expectedPaths.push(expected[0]),v=>v.expectedPaths.push('restaurant-os/.env'),v=>v.baseSha=TARGET]){
  const value=structuredClone(manifest);change(value);assert.throws(()=>explicitPaths(value));
 }
});
test('new files are explicitly bound to approved paths and never inherited from another round',()=>{
 const fresh='restaurant-os/apps/menu/src/new-reviewed.test.ts';
 const manifest={baseSha:BASE,newFiles:[fresh],expectedPaths:[fresh]};
 assert.deepEqual(explicitPaths(manifest),[fresh]);
 assert.throws(()=>explicitPaths({...manifest,newFiles:[fresh,fresh]}),/EXPLICIT_NEW_SOURCE_SCOPE_REQUIRED/);
 assert.throws(()=>explicitPaths({...manifest,newFiles:['restaurant-os/historical-untracked.png']}),/EXPLICIT_NEW_SOURCE_SCOPE_REQUIRED/);
});
