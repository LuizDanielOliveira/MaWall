'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {execute,ROSTER,PROJECT,ENVIRONMENT,API_ID,PRIMARY,inventory}=require('./round5-release-executor.cjs');
const strict=require('./round5-schema-postdeploy-readonly.cjs');
const TARGET='a'.repeat(40), OLD='b'.repeat(40), TOKEN='[REDIGIDO:segredo]', PRIVATE='PRIVATE_BUSINESS_DATA';
const TIME='2026-10-01T08:00:00.000Z';
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function fixture(){
 const state={mutations:[],reports:[],network:0,paused:true,sourceCalls:0,tokenToPublic:[],rows:ROSTER.map((s,i)=>({...s,deploymentId:id(i+10),commit:i<5?TARGET:OLD,status:'SUCCESS',createdAt:'2026-10-01T07:55:00.000Z',targetSuccess:i<5})),values:new Map(),failWrite:0};
 for(const s of ROSTER)state.values.set(s.id,{PUBLIC_CUSTOMER_PASSWORD_LOGIN:'true',PUBLIC_CUSTOMER_LOGIN:'false',PUBLIC_TABLE:'true',CUSTOMER_SAVED_CARDS_ENABLED:'true',METRICS_TOKEN:TOKEN,STOREFRONT_PUBLIC_ORIGIN:PRIMARY,STOREFRONT_API_URL:'https://intelligent-charm-production-277c.up.railway.app/api',PUBLIC_STORE_ORIGIN:PRIMARY,CUSTOMER_ACCOUNT_PUBLIC_ORIGIN:PRIMARY,DATABASE_URL:PRIVATE});
 state.proof={status:'PASS',targetCommit:TARGET,finishedAt:'2026-10-01T07:59:40.000Z',repositorySchema:{migrationDirectoryCount:293,migrationHead:strict.MIGRATION,schemaFingerprint:'sha256:0123456789abcdef'},requiredSchemaMigrations:{confirmed:true,migrations:strict.REQUIRED_MIGRATIONS},services:state.rows.slice(0,5).map(s=>({serviceId:s.id,deploymentId:s.deploymentId,commit:TARGET,createdAt:s.createdAt,component:strict.ROSTER.find(r=>r.name===s.name).component}))};
 const fleet=()=>({status:200,body:{service:'restaurant-os-api',ok:true,registryConfigured:true,registryError:null,commit:TARGET,expected:strict.ROSTER.map(s=>s.component),members:strict.ROSTER.map(s=>({component:s.component,role:s.role,commit:TARGET,migrationHead:strict.MIGRATION,schemaFingerprint:'sha256:0123456789abcdef',startedAt:'2026-10-01T07:57:00.000Z',seenAt:'2026-10-01T07:59:40.000Z',instance:PRIVATE}))}});
 state.deps={now:()=>TIME,source:async target=>{state.sourceCalls++;assert.equal(target,TARGET);return {line:`release=${TARGET},restaurant-os-api=${TARGET},restaurant-os-web=${TARGET},restaurant-os-menu=${TARGET}`,services:{'restaurant-os-api':TARGET,'restaurant-os-web':TARGET,'restaurant-os-menu':TARGET}};},inventory:async()=>structuredClone(state.rows),variables:async service=>structuredClone(state.values.get(service)),walletDefaultDisabled:()=>true,baseline:()=>({version:1,round:5,projectId:PROJECT,environmentId:ENVIRONMENT,services:ROSTER.slice(5).map(s=>({id:s.id,name:s.name,enabled:true}))}),strictReceipt:()=>structuredClone(state.proof),strict:async()=>structuredClone(state.proof),front:async operation=>{if(operation==='read-status')return {status:'READ_ONLY',before:{services:ROSTER.slice(5).map(s=>({enabled:!state.paused}))}};if(operation==='pause-frontends'){state.paused=true;return {status:'PAUSED_CONFIRMED',mutations:2,actions:[]};}assert.equal(operation,'restore-frontends');state.paused=false;return {status:'ORIGINAL_AUTODEPLOY_RESTORED',mutations:2,actions:[]};},get:async(url,token)=>{state.network++;if(!url.includes('/api/health/')){state.tokenToPublic.push(token);assert.equal(token,undefined);}else assert.equal(token,TOKEN);if(url.endsWith('/public/v1/s/design'))return {status:200,body:{onlinePayment:{card:{mode:'offered',provider:'mercadopago',environment:'production',publicKey:'PUBLIC_KEY_NOT_LOGGED'}},name:PRIVATE}};if(url.endsWith('/fleet'))return fleet();if(url.includes('/api/health/'))return {status:200,body:{commit:TARGET,migrationHead:strict.MIGRATION,schemaFingerprint:'sha256:0123456789abcdef'}};return {status:200,body:{service:url.includes('pedir.mawall')?'restaurant-os-menu':'restaurant-os-web',commit:TARGET}};},cli:async args=>{state.mutations.push(args);if(state.failWrite===state.mutations.length)throw Error(TOKEN+' '+PRIVATE);if(args[0]==='variable'){assert.equal(args[1],'set');assert.equal(args.at(-1),'--skip-deploys');const [key,value]=args[2].split('=');state.values.get(args[8])[key]=value;return 'ACK_WITH_PRIVATE_OUTPUT_IGNORED';}const variables=JSON.parse(args[3]);assert.equal(variables.environmentId,ENVIRONMENT);assert.equal(variables.commitSha,TARGET);return JSON.stringify({data:{serviceInstanceDeployV2:id(100+state.mutations.length)}});},watchdogDeploy:async(target,line)=>{state.mutations.push(['watchdog',target,line]);return 'Current Version ID: '+id(999);},save:report=>{const serialized=JSON.stringify(report);for(const forbidden of [TOKEN,PRIVATE,'PUBLIC_KEY_NOT_LOGGED'])assert.equal(serialized.includes(forbidden),false);state.reports.push(structuredClone(report));}};
 return state;
}
test('default dry plan performs no network or mutation and needs no target',async()=>{const s=fixture();const r=await execute(undefined,null,s.deps);assert.equal(r.status,'DRY_PLAN_NO_NETWORK');assert.equal(s.network,0);assert.equal(s.sourceCalls,0);assert.equal(s.mutations.length,0);});
test('old or recycled strict292 proof prevents frontend deployment',async()=>{const s=fixture();s.proof.repositorySchema.migrationDirectoryCount=292;const r=await execute('deploy-frontends',TARGET,s.deps);assert.equal(r.errorClass,'STRICT293_REQUIRED');assert.equal(s.mutations.length,0);});
test('frontend promotion requires fresh strict deployment IDs and runtime schema',async()=>{for(const mode of ['stale','uuid','runtime']){const s=fixture();if(mode==='stale')s.proof.finishedAt='2026-10-01T07:00:00.000Z';if(mode==='uuid')s.proof.services[2].deploymentId=id(12345);if(mode==='runtime'){const get=s.deps.get;s.deps.get=async(url,t)=>url.endsWith('/version')?{status:200,body:{commit:OLD}}:get(url,t);}const r=await execute('deploy-frontends',TARGET,s.deps);assert.equal(r.status,'STOPPED');assert.equal(s.mutations.length,0);}});
test('frontends deploy only missing target; an in-progress target is never redeployed',async()=>{const s=fixture();s.rows[5].commit=TARGET;s.rows[5].status='BUILDING';const r=await execute('deploy-frontends',TARGET,s.deps);assert.equal(r.status,'FRONTENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED');assert.equal(s.mutations.length,1);assert.equal(JSON.parse(s.mutations[0][3]).serviceId,ROSTER[6].id);});
test('backend exact fallback skips SUCCESS and pending targets but admits SKIPPED target',async()=>{const s=fixture();s.rows[0].status='SKIPPED';s.rows[0].targetSuccess=false;s.rows[1].status='BUILDING';s.rows[1].targetSuccess=false;const r=await execute('deploy-backends',TARGET,s.deps);assert.equal(r.status,'BACKENDS_REQUESTED_OR_PRESENT_NOT_CERTIFIED');assert.equal(s.mutations.length,1);assert.equal(JSON.parse(s.mutations[0][3]).serviceId,API_ID);});
test('failed target never triggers automatic retry',async()=>{const s=fixture();s.rows[0].status='FAILED';s.rows[0].targetSuccess=false;const r=await execute('deploy-backends',TARGET,s.deps);assert.equal(r.errorClass,'FAILED_TARGET_REQUIRES_INSPECTION');assert.equal(s.mutations.length,0);});
test('watchdog refuses partial-seven deployment mapping',async()=>{const s=fixture();const r=await execute('retag-watchdog',TARGET,s.deps);assert.equal(r.errorClass,'ALL_SEVEN_TARGET_SUCCESS_REQUIRED');assert.equal(s.mutations.length,0);});
test('whole-seven watchdog retag requires runtime manifests and no secret is sent to public endpoints',async()=>{const s=fixture();s.rows.slice(5).forEach(r=>{r.commit=TARGET;r.targetSuccess=true;});const r=await execute('retag-watchdog',TARGET,s.deps);assert.equal(r.status,'WHOLE_RELEASE_RETAGGED_PROBES_PENDING');assert.equal(r.mutations,1);assert.deepEqual(s.tokenToPublic,[undefined,undefined]);assert.equal(r.watchdogVersionId,id(999));assert.equal(r.roster.includes(`restaurant-os-menu=${TARGET}`),true);});
test('restore is explicit and requires full seven runtime proof',async()=>{const s=fixture();const r=await execute('restore-frontends',TARGET,s.deps);assert.equal(r.errorClass,'ALL_SEVEN_TARGET_SUCCESS_REQUIRED');assert.equal(s.paused,true);s.rows.slice(5).forEach(r=>{r.commit=TARGET;r.targetSuccess=true;});assert.equal((await execute('restore-frontends',TARGET,s.deps)).status,'ORIGINAL_AUTODEPLOY_RESTORED');assert.equal(s.paused,false);});
function rawInventory(){return{id:PROJECT,environments:{edges:[{node:{id:ENVIRONMENT,name:'production',serviceInstances:{edges:ROSTER.map((s,i)=>{const meta={commitHash:TARGET,rootDirectory:'/restaurant-os',configFile:s.manifest==='web'?'/restaurant-os/railway.json':`/restaurant-os/deploy/railway/${s.manifest}/railway.json`};return{node:{serviceId:s.id,serviceName:s.name,environmentId:ENVIRONMENT,source:{repo:'LuizDanielOliveira/MaWall'},latestDeployment:{id:id(i+10),status:'SUCCESS',createdAt:'2026-10-01T07:55:00.000Z',meta},activeDeployments:[{status:'SUCCESS',meta:{...meta,commitHash:OLD}}]}};})}}}]}};}
test('BUILDING/QUEUED null metadata remains transitional, preserves predecessor contract and never proves SUCCESS',()=>{for(const status of ['BUILDING','QUEUED','DEPLOYING','INITIALIZING','WAITING']){const raw=rawInventory(),row=raw.environments.edges[0].node.serviceInstances.edges[0].node;row.latestDeployment.status=status;row.latestDeployment.meta.rootDirectory=null;row.latestDeployment.meta.configFile=null;row.latestDeployment.meta.serviceManifest={build:{builder:'RAILPACK'}};const projected=inventory(raw,TARGET)[0];assert.equal(projected.status,status);assert.equal(projected.metadataState,'TRANSITIONAL_UNAVAILABLE');assert.equal(projected.activePredecessorContractVerified,true);assert.equal(projected.targetSuccess,false);}});
test('contradictory metadata is rejected even during build, as is missing SUCCESS metadata',()=>{for(const mode of ['root','config','success','predecessor']){const raw=rawInventory(),row=raw.environments.edges[0].node.serviceInstances.edges[0].node;row.latestDeployment.status='BUILDING';row.latestDeployment.meta.rootDirectory=null;row.latestDeployment.meta.configFile=null;if(mode==='root')row.latestDeployment.meta.rootDirectory='/foreign';if(mode==='config')row.latestDeployment.meta.configFile='/foreign.json';if(mode==='success')row.latestDeployment.status='SUCCESS';if(mode==='predecessor')row.activeDeployments[0].meta.configFile='/foreign.json';assert.throws(()=>inventory(raw,TARGET));}});

test('round5 flags are checked across all five services before ANY fallback mutation',async()=>{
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
 assert.equal((await execute('deploy-frontends',TARGET,s.deps)).errorClass,'ROUND5_BASELINE_REQUIRED');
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
test('strict-schema cannot relabel a previous292 PASS child as strict293',async()=>{
 const s=fixture();s.proof.repositorySchema.migrationDirectoryCount=292;
 const result=await execute('strict-schema',TARGET,s.deps);assert.equal(result.errorClass,'STRICT293_REQUIRED');assert.equal(s.mutations.length,0);
});
