'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {project,verifyArtifacts}=require('./round7-password-ui-proof.cjs');
const target='a'.repeat(40),promoted='2026-10-01T14:20:00.000Z';
const good=()=>({status:'PASS',targetSha:target,scope:'customer-password-only',observedPublicRuntimeSha:target,publicRuntimeCheckedAt:'2026-10-01T14:20:59.000Z',checkedAt:'2026-10-01T14:21:00.000Z',passwordMinimum:5,passwordMaximum:128,noCustomerOrOrderMutations:true,evidence:[{path:'public-password-form.png',bytes:5,sha256:'c'.repeat(64)}]});
test('password UI proof binds target, publication timing and narrow mutation-free acceptance',()=>{assert.equal(project(good(),target,promoted).passwordMinimum,5);});
test('stale UI, pending UI, account writes and unsupported policy cannot close the release',()=>{
 for(const patch of [
  {targetSha:'b'.repeat(40)}, {status:'PENDING'}, {scope:'other-product-work'},
  {checkedAt:'2026-10-01T14:19:59.999Z'}, {passwordMinimum:8},
  {passwordMaximum:129}, {noCustomerOrOrderMutations:false}, {evidence:[]}
 ])assert.throws(()=>project({...good(),...patch},target,promoted));
 assert.throws(()=>project(undefined,target,promoted));
});
test('published UI requires an observed public runtime SHA and a preceding post-promotion public read',()=>{
 for(const patch of [{observedPublicRuntimeSha:'b'.repeat(40)},{observedPublicRuntimeSha:undefined},{publicRuntimeCheckedAt:'2026-10-01T14:19:59.999Z'},{publicRuntimeCheckedAt:'2026-10-01T14:21:00.001Z'}])assert.throws(()=>project({...good(),...patch},target,promoted));
});
test('empty, unbound, duplicate and out-of-round evidence references cannot close acceptance',()=>{
 const entry=good().evidence[0];
 for(const evidence of [[null],[''],['does-not-exist-r6.png'],[{...entry,path:'../ui-round6/old.png'}],[{...entry,path:'C:/old.png'}],[{...entry,sha256:'invalid'}],[{...entry,bytes:0}],[entry,{...entry,path:'PUBLIC-PASSWORD-FORM.PNG'}]])assert.throws(()=>project({...good(),evidence},target,promoted));
});
test('caller binds real artifact bytes and hash, and rejects missing or replaced evidence',()=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'mawall-r7-ui-proof-'));
 const file=path.join(root,'form.png'),bytes=Buffer.from('proof');
 const entry={path:'form.png',bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};
 try{
  fs.writeFileSync(file,bytes);assert.deepEqual(verifyArtifacts([entry],root),[entry]);
  assert.throws(()=>verifyArtifacts([{...entry,path:'missing.png'}],root));
  fs.writeFileSync(file,'other');assert.throws(()=>verifyArtifacts([entry],root),/HASH_MISMATCH/);
  fs.writeFileSync(file,'other-longer');assert.throws(()=>verifyArtifacts([entry],root),/BYTES_MISMATCH/);
 }finally{fs.unlinkSync(file);fs.rmdirSync(root);}
});
