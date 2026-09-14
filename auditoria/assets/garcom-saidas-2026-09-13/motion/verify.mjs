import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=dirname(fileURLToPath(import.meta.url));
const json=async path=>JSON.parse(await readFile(join(root,path),'utf8'));
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
async function files(path=''){const result=[];for(const e of await readdir(join(root,path),{withFileTypes:true})){const p=(path?path+'/':'')+e.name;if(e.isDirectory())result.push(...await files(p));else result.push(p);}return result.sort();}
const manifest=await json('manifest.json');
assert.deepEqual((await files()).filter(f=>f!=='manifest.json'),manifest.files.map(f=>f.path).sort());
for(const file of manifest.files){const bytes=await readFile(join(root,file.path));assert.equal(bytes.length,file.bytes,file.path);assert.equal(hash(bytes),file.sha256,file.path);}
const verification=await json('verification.json');
assert.equal(verification.verdict,'PASS');assert.equal(verification.runtimeCommit,'9ce6daca4752d2845691a59353e7256e1ff0cb57');assert.equal(verification.sourceEquivalence.target,'cfd12947e6f9004c4649420c4c470de125ee50df');
const exits=[];
for(const [folder,total,original] of [['primary',22,'after-motion-final'],['extra',8,'after-motion-extra']]){
 const data=await json(folder+'/results.json'),summary=await json(folder+'/summary.json'),matrix=await json(folder+'/matrix.json');
 assert.equal(data.results.length,total);assert.equal(summary.passed,total);assert.deepEqual(summary.failed,[]);assert.deepEqual(matrix,data.results.map(r=>r.case));
 const proof=verification.proofs.find(p=>p.directory===original);
 assert.equal(hash(await readFile(join(root,folder,'results.json'))),proof.resultsSha256);
 assert.equal(hash(await readFile(join(root,'reproduction',`harness-${folder}.mjs`))),data.metadata.harnessHash);
 assert.equal(hash(await readFile(join(root,'reproduction/fixture.json'))),data.metadata.fixtureHash);
 assert.equal(data.metadata.version.commit,verification.runtimeCommit);assert.equal(data.metadata.distHash,verification.distSha256);
 for(const result of data.results){assert.equal(result.verdict,'PASS',result.case.id);if(folder!=='primary')continue;const settled=result.departureSettled;assert.equal(settled.ids.length,0);assert.equal(settled.copies,0);assert.deepEqual(settled.errors,[]);
  if(result.case.motion==='reduce'){assert.equal(settled.calls.length,0);assert.equal(settled.exits.length,0);}else{assert.ok(settled.exits.length);const last=settled.exits.at(-1);assert.ok(result.departureEarly.at-last.at<360);for(const e of settled.exits){assert.equal(e.duration,360);assert.equal(e.inert,true);assert.equal(e.hidden,'true');assert.equal(e.ids,0);assert.equal(e.enabledControls,0);assert.equal(e.sample100.connected,true);assert.ok(Number(e.sample100.opacity)>.5);assert.equal(e.connectedAfter500,false);assert.ok(e.finishedAt-e.at>=300&&e.finishedAt-e.at<500);exits.push(e);}}
  if(result.case.route==='orders')assert.equal(settled.mutations.length,0);else{assert.equal(result.undo.mutations.length,0);assert.ok(settled.mutations[0].at-result.undo.at>=4900);assert.equal(settled.mutations.length,result.case.view==='pass'?1:2);}
 }
}
assert.equal(exits.length,13);assert.equal(verification.burst.managedAnimations,8);assert.equal(verification.burst.exits,1);assert.equal(verification.nativeHidden.hidden,true);assert.equal(verification.nativeHidden.copiesAfterHide,0);assert.equal(verification.sourceEquivalence.verifiedBlobs.length,17);
if(process.argv.includes('--git')){
 const repository=execFileSync('git',['rev-parse','--show-toplevel'],{cwd:root,encoding:'utf8'}).trim();
 for(const entry of verification.sourceEquivalence.verifiedBlobs){for(const commit of [verification.runtimeCommit,verification.sourceEquivalence.target])assert.equal(execFileSync('git',['rev-parse',`${commit}:${entry.file}`],{cwd:repository,encoding:'utf8'}).trim(),entry.blob);}
 for(const path of await files()){const absolute=resolve(root,path),repoPath=relative(repository,absolute).replaceAll('\\','/');const raw=execFileSync('git',['hash-object','--no-filters',absolute],{cwd:repository,encoding:'utf8'}).trim();const filtered=execFileSync('git',['hash-object','--path='+repoPath,absolute],{cwd:repository,encoding:'utf8'}).trim();assert.equal(raw,filtered,'Git byte preservation: '+path);}
}
console.log(JSON.stringify({verdict:'PASS',files:manifest.files.length,totalCases:30,exitSamples:exits.length,runtime:verification.runtimeCommit,sourceEquivalentTo:verification.sourceEquivalence.target,gitBlobsAndBytesVerified:process.argv.includes('--git')},null,2));
