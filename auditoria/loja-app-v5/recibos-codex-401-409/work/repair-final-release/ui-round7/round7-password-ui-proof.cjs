'use strict';
// Closed public-password acceptance only; never creates an account or an order.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
function artifactEntries(evidence){
 const fail=()=>{throw Error('ROOT_UI_EVIDENCE_REQUIRED');};
 if(!Array.isArray(evidence)||evidence.length===0)fail();
 const paths=new Set();
 for(const row of evidence){
  if(!row||typeof row.path!=='string'||row.path.trim()!==row.path||/^[/\\]/.test(row.path)||/[\x00-\x1f\x7f:]/.test(row.path)||row.path.split(/[/\\]/).some(part=>!part||part==='.'||part==='..')||!Number.isSafeInteger(row.bytes)||row.bytes<=0||row.bytes>50*1024*1024||!/^[a-f0-9]{64}$/.test(row.sha256??''))fail();
  const normalized=row.path.replaceAll('\\','/').toLowerCase();
  if(paths.has(normalized)||normalized==='root-production-ui-receipt.json')fail();paths.add(normalized);
 }
 return evidence;
}
function project(proof,target,afterPromotion){
 const guard=(ok,code)=>{if(!ok)throw Error(code);};
 guard(/^[a-f0-9]{40}$/.test(target??''),'ROOT_UI_EXACT_TARGET_REQUIRED');
 guard(proof?.targetSha===target&&proof.status==='PASS'&&proof.scope==='customer-password-only','ROOT_PASSWORD_UI_PROOF_REQUIRED');
 guard(proof.passwordMinimum===5&&proof.passwordMaximum===128&&proof.noCustomerOrOrderMutations===true,'ROOT_PASSWORD_UI_POLICY_OR_MUTATION_MISMATCH');
 const checked=Date.parse(proof.checkedAt),runtimeChecked=Date.parse(proof.publicRuntimeCheckedAt),promoted=Date.parse(afterPromotion);
 guard(proof.observedPublicRuntimeSha===target&&Number.isFinite(checked)&&Number.isFinite(runtimeChecked)&&Number.isFinite(promoted)&&runtimeChecked>=promoted&&checked>=runtimeChecked,'ROOT_UI_PUBLISHED_RUNTIME_PROOF_REQUIRED');
 return {status:'PASS',targetSha:target,observedPublicRuntimeSha:target,publicRuntimeCheckedAt:proof.publicRuntimeCheckedAt,checkedAt:proof.checkedAt,scope:proof.scope,passwordMinimum:5,passwordMaximum:128,noCustomerOrOrderMutations:true,evidence:artifactEntries(proof.evidence)};
}
function verifyArtifacts(evidence,directory){
 const root=fs.realpathSync(directory);
 return artifactEntries(evidence).map(row=>{
  const real=fs.realpathSync(path.resolve(root,row.path));
  const relative=path.relative(root,real);
  if(!relative||relative==='..'||relative.startsWith('..'+path.sep)||path.isAbsolute(relative))throw Error('ROOT_UI_ARTIFACT_OUTSIDE_ROUND');
  const stat=fs.statSync(real);
  if(!stat.isFile()||stat.size!==row.bytes)throw Error('ROOT_UI_ARTIFACT_BYTES_MISMATCH');
  const sha256=crypto.createHash('sha256').update(fs.readFileSync(real)).digest('hex');
  if(sha256!==row.sha256)throw Error('ROOT_UI_ARTIFACT_HASH_MISMATCH');
  return {path:row.path,bytes:stat.size,sha256};
 });
}
module.exports={project,verifyArtifacts};
