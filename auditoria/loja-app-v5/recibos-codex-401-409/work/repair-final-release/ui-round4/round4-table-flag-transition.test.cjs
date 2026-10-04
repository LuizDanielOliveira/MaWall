'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {execute,fixedArgs}=require('./round4-table-flag-transition.cjs');
const release=require('./round4-release-executor.cjs');
const PRIOR='a'.repeat(40),SECRET='[REDIGIDO:segredo]';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function fixture(){
 const state={mutations:[],reports:[],paused:true,failWrite:0,inventoryCalls:0,sourceCalls:0,rows:release.ROSTER.map((s,index)=>({...s,deploymentId:id(index+1),targetSuccess:true,status:'SUCCESS',commit:PRIOR})),values:new Map()};
 state.rows.slice(0,5).forEach(row=>state.values.set(row.id,{PUBLIC_TABLE:'false',PUBLIC_CUSTOMER_PASSWORD_LOGIN:'true',CUSTOMER_SAVED_CARDS_ENABLED:'true',PUBLIC_CUSTOMER_LOGIN:'false',METRICS_TOKEN:SECRET,DATABASE_URL:SECRET,PUBLIC_CARD_ONLINE:row.id===release.API_ID?'true':'false'}));
 state.deps={now:()=> '2026-10-01T11:00:00.000Z',verifyWorking:async()=>{state.sourceCalls++;return {count:62,snapshotDigest:'b'.repeat(64)};},baseline:()=>({version:1,round:4,projectId:release.PROJECT,environmentId:release.ENVIRONMENT,services:release.ROSTER.slice(5).map(s=>({id:s.id,name:s.name,enabled:true}))}),front:async()=>({status:'READ_ONLY',before:{services:release.ROSTER.slice(5).map(s=>({enabled:!state.paused}))}}),inventory:async target=>{assert.equal(target,PRIOR);state.inventoryCalls++;return structuredClone(state.rows);},variables:async service=>structuredClone(state.values.get(service)),cli:async args=>{assert.deepEqual(args,fixedArgs(args[8]));state.mutations.push(args);if(state.failWrite===state.mutations.length)throw Error(SECRET);state.values.get(args[8]).PUBLIC_TABLE='true';return 'PRIVATE_OUTPUT_IGNORED '+SECRET;},save:report=>{assert.ok(!JSON.stringify(report).includes(SECRET));state.reports.push(structuredClone(report));}};
 return state;
}
test('default dry plan makes no source, inventory, variable or mutation calls',async()=>{
 const s=fixture();s.deps.inventory=s.deps.variables=()=>{throw Error('NO_NETWORK');};
 const r=await execute(undefined,null,s.deps);assert.equal(r.status,'DRY_PLAN_NO_NETWORK');assert.equal(s.sourceCalls,0);assert.equal(s.mutations.length,0);assert.equal(r.commands.length,5);
});
test('explicit transition changes PUBLIC_TABLE only on five fixed services with skip-deploys',async()=>{
 const s=fixture();const r=await execute('configure-table',PRIOR,s.deps);assert.equal(r.status,'TABLE_TRUE_FIVE_CONFIRMED_NO_DEPLOY');assert.equal(r.mutations,5);assert.deepEqual(s.mutations.map(a=>a[8]),release.ROSTER.slice(0,5).map(s=>s.id));
 assert.ok(s.mutations.every(a=>a[2]==='PUBLIC_TABLE=true'&&a.at(-1)==='--skip-deploys'));assert.ok(r.before.every(s=>s.flags.PUBLIC_TABLE===false));assert.ok(r.after.every(s=>s.flags.PUBLIC_TABLE===true));
});
test('already true flags remain untouched and mixed state is completed without rewriting true services',async()=>{
 const s=fixture();s.values.get(release.ROSTER[0].id).PUBLIC_TABLE='true';const r=await execute('configure-table',PRIOR,s.deps);assert.equal(r.mutations,4);assert.equal(r.actions[0].kind,'ALREADY_TRUE_NO_WRITE');
 const again=await execute('configure-table',PRIOR,s.deps);assert.equal(again.mutations,0);assert.equal(s.mutations.length,4);
});
test('unfrozen source, old baseline, unpaused fronts, unstable deployment or changed flags block before any write',async()=>{
 for(const mode of ['source','baseline','pause','deployment','password','wallet','otp','sms','whatsapp']){
  const s=fixture();
  if(mode==='source')s.deps.verifyWorking=async()=>{throw Error('FROZEN_SOURCE_BYTES_CHANGED');};
  if(mode==='baseline'){const original=s.deps.baseline;s.deps.baseline=()=>({...original(),round:3});}
  if(mode==='pause')s.paused=false;
  if(mode==='deployment')s.rows[3].targetSuccess=false;
  if(mode==='password')s.values.get(release.ROSTER[4].id).PUBLIC_CUSTOMER_PASSWORD_LOGIN='false';
  if(mode==='wallet')s.values.get(release.ROSTER[4].id).CUSTOMER_SAVED_CARDS_ENABLED='false';
  if(mode==='otp')s.values.get(release.ROSTER[4].id).PUBLIC_CUSTOMER_LOGIN='true';
  if(['sms','whatsapp'].includes(mode))s.values.get(release.ROSTER[4].id).CUSTOMER_OTP_CHANNEL=mode;
  assert.equal((await execute('configure-table',PRIOR,s.deps)).status,'STOPPED');assert.equal(s.mutations.length,0);
 }
});
test('unknown variable-write outcome stops once and never retries, redeploys or rolls back',async()=>{
 const s=fixture();s.failWrite=2;const r=await execute('configure-table',PRIOR,s.deps);assert.equal(r.status,'WRITE_OUTCOME_REQUIRES_OBSERVATION');assert.equal(s.mutations.length,2);assert.equal(s.values.get(release.API_ID).PUBLIC_TABLE,'true');
});
test('read-status observes mixed flags without freeze, baseline or writes',async()=>{
 const s=fixture();s.values.get(release.API_ID).PUBLIC_TABLE='true';s.deps.verifyWorking=s.deps.baseline=s.deps.front=()=>{throw Error('NO_MUTATION_GATE');};
 const r=await execute('read-status',PRIOR,s.deps);assert.equal(r.status,'TABLE_TRANSITION_PENDING');assert.equal(r.before[0].flags.PUBLIC_TABLE,true);assert.equal(s.mutations.length,0);
});
test('an unrelated credential or runtime change during readback is detected without secret output',async()=>{
 for(const mode of ['variables','deployment']){
  const s=fixture();const write=s.deps.cli;
  s.deps.cli=async args=>{const result=await write(args);if(mode==='variables')s.values.get(args[8]).DATABASE_URL='different-secret';else s.rows[0].deploymentId=id(100);return result;};
  const r=await execute('configure-table',PRIOR,s.deps);assert.equal(r.status,'WRITE_OUTCOME_REQUIRES_OBSERVATION');assert.equal(r.errorClass,mode==='variables'?'UNRELATED_VARIABLES_CHANGED':'SKIP_DEPLOYS_RUNTIME_CHANGED');
 }
});
