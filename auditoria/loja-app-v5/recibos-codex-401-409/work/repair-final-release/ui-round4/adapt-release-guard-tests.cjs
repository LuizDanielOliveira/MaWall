'use strict';
const fs=require('node:fs'),path=require('node:path');
const file=name=>path.join(__dirname,name);
let source=fs.readFileSync(file('round4-release-executor.test.cjs'),'utf8');
source=source.replace(',defaultBranchWalletDisabled','');
source=source.replace("PUBLIC_TABLE:'false',METRICS_TOKEN", "PUBLIC_TABLE:'true',CUSTOMER_SAVED_CARDS_ENABLED:'true',METRICS_TOKEN");
source=source.replaceAll('{version:1,projectId:', '{version:1,round:4,projectId:');
source=source.split(/\r?\n(?=test\()/).filter(part=>!/^test\('(pinned migration|wallet|SMS\/table|config unknown|canonical origin)/.test(part)).join('\n');
source=source.replace("s.proof.repositorySchema.migrationDirectoryCount=291", "s.proof.repositorySchema.migrationDirectoryCount=292");
source=source.replace('old or recycled strict291', 'old or recycled strict292');
source+=`
test('round4 flags are checked across all five services before ANY fallback mutation',async()=>{
 for(const [key,value]of [['PUBLIC_TABLE','false'],['PUBLIC_CUSTOMER_LOGIN','true'],['PUBLIC_CUSTOMER_PASSWORD_LOGIN','false'],['CUSTOMER_SAVED_CARDS_ENABLED','false'],['CUSTOMER_OTP_CHANNEL','sms'],['CUSTOMER_OTP_CHANNEL','whatsapp']]){
  const s=fixture();s.rows[0].commit=OLD;s.rows[0].targetSuccess=false;
  s.values.get(ROSTER[4].id)[key]=value;
  const result=await execute('deploy-backends',TARGET,s.deps);
  assert.equal(result.status,'STOPPED');assert.equal(s.mutations.length,0);
 }
});
test('password/table/wallet already true and OTP false are preserved without variable writes',async()=>{
 const s=fixture();s.rows.slice(5).forEach(r=>{r.commit=TARGET;r.targetSuccess=true;});
 assert.equal((await execute('verify-release',TARGET,s.deps)).status,'WHOLE_SEVEN_STRICT293_RUNTIME_PASS');
 assert.equal(s.mutations.length,0);
 assert.equal((await execute('configure-wallet-global',null,s.deps)).errorClass,'UNKNOWN_OPERATION');
 assert.equal((await execute('configure-origin',null,s.deps)).errorClass,'UNKNOWN_OPERATION');
});
test('prior baseline cannot authorize this round frontend promotion',async()=>{
 const s=fixture();const original=s.deps.baseline;s.deps.baseline=()=>({...original(),round:3});
 assert.equal((await execute('deploy-frontends',TARGET,s.deps)).errorClass,'ROUND4_BASELINE_REQUIRED');
 assert.equal(s.mutations.length,0);
});
test('strict293 requires new migration checksum, new head and fresh exact receipt',async()=>{
 for(const mode of ['checksum','head','confirmed']){
  const s=fixture();
  if(mode==='checksum')s.proof.requiredSchemaMigrations.migrations=s.proof.requiredSchemaMigrations.migrations.slice(0,-1);
  if(mode==='head')s.proof.repositorySchema.migrationHead='20261001005000_customer_persistent_identity';
  if(mode==='confirmed')s.proof.requiredSchemaMigrations.confirmed=false;
  const result=await execute('deploy-frontends',TARGET,s.deps);assert.equal(result.status,'STOPPED');assert.equal(s.mutations.length,0);
 }
});
test('source freeze rejection prevents inventory, token reads or mutation',async()=>{
 const s=fixture();s.deps.source=async()=>{throw Error('FROZEN_SOURCE_BYTES_CHANGED');};
 s.deps.inventory=s.deps.variables=()=>{throw Error('must not read remotely');};
 assert.equal((await execute('deploy-frontends',TARGET,s.deps)).status,'STOPPED');assert.equal(s.network,0);assert.equal(s.mutations.length,0);
});
test('unknown backend write outcome never retries or invokes watchdog',async()=>{
 const s=fixture();s.rows[0].commit=OLD;s.rows[0].targetSuccess=false;s.failWrite=1;
 const result=await execute('deploy-backends',TARGET,s.deps);assert.equal(result.status,'WRITE_OUTCOME_REQUIRES_OBSERVATION');assert.equal(s.mutations.length,1);
});
`;
fs.writeFileSync(file('round4-release-executor.test.cjs'),source);
source=fs.readFileSync(file('round4-frontend-rollout.test.cjs'),'utf8');
source=source.split(/\r?\n(?=test\()/).filter(part=>!/^test\('(old API|missing RAM|exact SHA promotion)/.test(part)).join('\n');
source=source.replace("  assert.equal((await execute('deploy-frontends',SHA,f.deps)).status,'DEPLOYMENTS_REQUESTED_NOT_YET_SUCCESS');\n",'');
source=source.replace("assert.equal((await execute('deploy-frontends',SHA,f.deps)).errorClass,'TRIGGER_IDENTITY_MISMATCH')", "assert.equal((await execute('restore-frontends',null,f.deps)).errorClass,'TRIGGER_IDENTITY_MISMATCH')");
source+=`
test('standalone frontend deployment cannot bypass central strict293 proof',async()=>{
 const f=fixture();const result=await execute('deploy-frontends',SHA,f.deps);
 assert.equal(result.errorClass,'CENTRAL_STRICT293_PROMOTION_REQUIRED');assert.deepEqual(f.getCounts(),{toggles:0,deploys:0});
});
test('fresh round4 baseline is marked and cannot reuse round3 originals',async()=>{
 const f=fixture();await execute('pause-frontends',null,f.deps);const baseline=f.deps.readBaseline();assert.equal(baseline.round,4);
 f.deps.readBaseline=()=>({...baseline,round:3});
 assert.equal((await execute('restore-frontends',null,f.deps)).errorClass,'BASELINE_IDENTITY_MISMATCH');
});
`;
fs.writeFileSync(file('round4-frontend-rollout.test.cjs'),source);
source=fs.readFileSync(file('round4-schema-postdeploy-readonly.test.cjs'),'utf8');
source+=`
test('round4 contract pins 293 and rejects source/version/fleet at prior292 head',async()=>{
 assert.equal(EXPECTED_COUNT,293);assert.equal(MIGRATION,'20261001010000_loyalty_teaser_presentation');
 assert.equal(CHECKSUM,'f3d91f3ab53b805de2ac71be5e6dd2b3c0b7d6681d27c20bfd2cad0f24e93a0e');
 for(const mode of ['sourceCount','sourceHead','version','fleet']){
  const s=fixture();
  if(mode==='sourceCount')s.schema.migrationCount=292;
  if(mode==='sourceHead')s.schema.migrationHead='20261001005000_customer_persistent_identity';
  if(mode==='version')s.version.body.migrationHead='20261001005000_customer_persistent_identity';
  if(mode==='fleet')s.fleet.body.members[0].migrationHead='20261001005000_customer_persistent_identity';
  assert.equal((await run(s)).status,'INCOMPLETE');privateAbsent(s);
 }
});
`;
fs.writeFileSync(file('round4-schema-postdeploy-readonly.test.cjs'),source);
console.log(JSON.stringify({status:'GUARD_TESTS_ADAPTED_LOCAL',network:0,mutations:0}));
